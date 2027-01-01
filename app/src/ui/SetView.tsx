// One setlist: play it, or change it.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { change, heading, moveItem, song, songs, type Item, type Setlist } from "../core/setlists";
import type { Session } from "../data/session";
import { Icon } from "./icons";
import { PencilSwitch } from "./PencilSwitch";
import { plain } from "./Library";

export const setAddress = (set: string, item?: string) => `#/set/${set}${item ? `/${item}` : ""}`;
export const whose = (s: Setlist) => (s.kind === "linked" ? `From ${s.source}` : s.kind === "group" ? "The group's" : "Just yours");

let carryOn = ""; // a list that has just taken the place of the one being changed

export function SetView({ session, set }: { session: Session; set: Setlist }) {
  const [changing, setChanging] = useState(() => (set.items.length === 0 && set.kind !== "linked") || carryOn === set.id);
  const [find, setFind] = useState("");
  const [lifted, setLifted] = useState<{ id: string; items: Item[] } | null>(null); // a song being dragged, and the order so far
  const [name, setName] = useState(set.name);
  const rows = useRef<HTMLOListElement>(null);
  const known = new Map(session.scores.map((s) => [s.id, s]));
  const playable = songs(set, (id) => known.has(id));
  const held = playable.every((i) => { const s = known.get(i.score)!; return s.from === "device" || s.heldEdition === s.edition; });
  const items = set.items, order = lifted?.items ?? items;

  // what the group named it, unless it is being typed here
  useEffect(() => setName(set.name), [set.name]);
  const wanted = playable.map((i) => i.score).join();
  useEffect(() => { void session.holdSet(set).catch(() => {}); /* the line under the name says so */ }, [session, set.id, wanted]); // eslint-disable-line

  const save = (c: Parameters<typeof change>[1]) => void session.saveSet(change(set, c));
  const edit = (id: string, c: Partial<Item>) => save({ items: set.items.map((i) => (i.id === id ? { ...i, ...c } : i)) });
  const rename = () => { const n = name.trim(); if (n && n !== set.name) save({ name: n.slice(0, 80) }); else setName(set.name); };
  const give = async (to: "private" | "unsorted" | "shared") => {
    const kind = to === "shared" ? "group" : "mine";
    if (kind === set.kind) return;
    const gaps = set.items.filter((i) => i.score && known.get(i.score)?.from === "device").length;
    if (kind === "group" && gaps) session.say(`${gaps === 1 ? "One song is" : `${gaps} songs are`} only on this device, so the others will see a gap there.`);
    // the group hasn't heard of this one, so it can simply become the group's
    if (set.kind === "mine") { await session.saveSet({ ...change(set, {}), kind, author: session.me, rev: 0, dirty: true }); return; }
    const theirs = set.kind === "group" && set.author !== session.me && !session.isLeader;
    const made = await session.copySet(set, theirs ? `${set.name} (my copy)` : set.name, kind);
    if (!theirs) await session.saveSet(change(set, { deleted: true }));
    carryOn = made.id;
    location.replace(setAddress(made.id));
  };
  const copy = async () => { location.hash = setAddress((await session.copySet(set, `${set.name} (my copy)`.slice(0, 80), "mine")).id); };
  const remove = async () => {
    if (!confirm(set.kind === "group" ? `Delete “${set.name}” for everyone in the group?` : `Delete “${set.name}”?`)) return;
    await session.saveSet(change(set, { deleted: true }));
    location.hash = "";
  };

  // ---- dragging a song by its handle ----
  // While one is being dragged the rows keep their places in the page, and only CSS puts them in the new order. Moving
  // the row itself would take it out from under the finger, and the browser would stop reporting the drag
  const lift = (e: ReactPointerEvent, id: string) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setLifted({ id, items: set.items }); };
  const drag = (e: ReactPointerEvent) => {
    if (!lifted) return;
    const at = lifted.items.findIndex((i) => i.id === lifted.id);
    const middles = lifted.items.map((i) => rows.current!.children[set.items.findIndex((x) => x.id === i.id)]).map((r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; });
    let to = at;
    while (to > 0 && e.clientY < middles[to - 1]) to--;
    while (to < middles.length - 1 && e.clientY > middles[to + 1]) to++;
    if (to !== at) setLifted({ ...lifted, items: moveItem(lifted.items, at, to) });
  };
  const drop = () => { if (lifted && lifted.items !== set.items) save({ items: lifted.items }); setLifted(null); };
  const nudge = (e: KeyboardEvent, at: number) => {
    const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (by) { e.preventDefault(); save({ items: moveItem(set.items, at, at + by) }); }
  };

  const words = plain(find).split(/\s+/).filter(Boolean);
  const offer = session.scores.filter((s) => (set.kind === "mine" || s.from === "group") && words.every((w) => plain(`${s.title} ${s.folder}`).includes(w)))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  return (
    <main className="library set">
      <header>
        <button type="button" className="labelled quiet" onClick={() => { location.hash = ""; }}><Icon name="back" />All scores</button>
        {changing ? <input className="name" aria-label="Setlist name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
          : <h1>{set.name}</h1>}
        <p className="hint">{whose(set)}. {playable.length} {playable.length === 1 ? "song" : "songs"}{playable.length > 0 && (held ? ", ready to play offline" : ", not all on this device yet")}</p>
      </header>
      {session.notice && <p className="alert" role="status">{session.notice}<button type="button" aria-label="Close" onClick={() => session.say(null)}><Icon name="close" /></button></p>}
      <div className="finder">
        {playable.length > 0 && <a className="button primary labelled" href={setAddress(set.id, playable[0].id)}><Icon name="play" />Play from the top</a>}
        {set.kind !== "linked" && <button type="button" aria-pressed={changing} onClick={() => setChanging(!changing)}>{changing ? "Done changing" : "Change"}</button>}
        <button type="button" onClick={() => void copy()}>{set.kind === "linked" ? "Make my own copy to change" : "Copy"}</button>
      </div>

      {!items.length && <p className="empty-list">{set.kind === "linked" ? "This concert has no scores yet." : "No songs yet. Add them from the list below, in the order you'll play them."}</p>}
      <ol ref={rows} className={`songs ${lifted ? "dragging" : ""}`}>
        {items.map((i, at) => {
          const s = i.score === null ? null : known.get(i.score), title = s?.title ?? i.note;
          const pages = i.from || i.to ? `pages ${i.from ?? 1} to ${i.to ?? "the end"}` : "";
          const n = s ? songs({ ...set, items: order.slice(0, order.findIndex((x) => x.id === i.id) + 1) }, (id) => known.has(id)).length : null;
          return (
            <li key={i.id} style={lifted ? { order: order.findIndex((x) => x.id === i.id) } : undefined} className={`${i.score === null ? "heading" : ""} ${lifted?.id === i.id ? "lifted" : ""}`}>
              {changing && <button type="button" className="handle" aria-label={`Move ${title || "this song"}. Use the up and down arrow keys`} onPointerDown={(e) => lift(e, i.id)} onPointerMove={drag} onPointerUp={drop} onPointerCancel={() => setLifted(null)} onKeyDown={(e) => nudge(e, at)}><Icon name="drag" /></button>}
              {i.score !== null && <span className="number">{n}</span>}
              <div className="song">
                {i.score === null ? (changing ? <Words value={i.note} label="Heading" hint="Second half" onSave={(note) => edit(i.id, { note })} /> : <h2>{i.note}</h2>)
                  : !s ? <span className="title gone">{session.group ? "A score that isn't in the group's folder any more" : "A score that isn't on this device"}</span>
                  : changing ? <span className="title">{s.title}</span>
                  : <a href={setAddress(set.id, i.id)}><span className="title">{s.title}</span></a>}
                {i.score !== null && (changing
                  ? <div className="details"><Words value={i.note} label={`How to play ${title}`} hint="How to play it" onSave={(note) => edit(i.id, { note })} />
                    <PageNumber value={i.from} label={`First page of ${title}`} hint="from page" onSave={(from) => edit(i.id, { from })} /><PageNumber value={i.to} label={`Last page of ${title}`} hint="to page" onSave={(to) => edit(i.id, { to })} /></div>
                  : (i.note || pages) && <small>{[i.note, pages].filter(Boolean).join(", ")}</small>)}
              </div>
              {changing && <button type="button" className="quiet" aria-label={`Take out ${title || "this song"}`} title="Take out" onClick={() => save({ items: set.items.filter((x) => x.id !== i.id) })}><Icon name="close" /></button>}
            </li>
          );
        })}
      </ol>

      {changing && <section className="adding">
        <h2>Add songs</h2>
        <div className="finder">
          <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a score" aria-label="Find a score to add" />
          <button type="button" onClick={() => save({ items: [...set.items, heading("")] })}>Add a heading</button>
        </div>
        <ul>{offer.slice(0, 60).map((s) => {
          const times = set.items.filter((i) => i.score === s.id).length;
          return <li key={s.id}><button type="button" className="add" aria-label={`Add ${s.title}`} onClick={() => save({ items: [...set.items, song(s.id)] })}><Icon name="plus" /><span className="title">{s.title}</span><small>{s.from === "device" ? "On this device only" : s.folder}</small></button>{times > 0 && <small>{times === 1 ? "In the list" : `In the list ${times} times`}</small>}</li>;
        })}</ul>
        {offer.length > 60 && <p className="hint">Showing 60 of {offer.length}. Type part of a name to find the rest.</p>}
        {!offer.length && <p className="hint">{find ? `No score matches “${find}”.` : "There are no scores to add yet."}</p>}
        {set.kind === "group" && session.scores.some((s) => s.from === "device") && <p className="hint">Scores that are only on this device can't go in a group setlist, because nobody else has them.</p>}
        <h2>This setlist</h2>
        {session.group && <div className="new-marks"><span>Who is it for?</span><PencilSwitch label="Who the setlist is for" value={set.kind === "group" ? "shared" : "private"} later={false} onChange={(v) => void give(v)} /></div>}
        {(set.kind === "mine" || set.author === session.me || session.isLeader) && <button type="button" className="danger labelled" onClick={() => void remove()}><Icon name="trash" />Delete this setlist</button>}
      </section>}
    </main>
  );
}

// Saved when the person leaves the box, so that each letter isn't a change for the whole group
function Words({ value, label, hint, onSave }: { value: string; label: string; hint: string; onSave: (v: string) => void }) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  return <input value={typed} aria-label={label} placeholder={hint} maxLength={500} onChange={(e) => setTyped(e.target.value)}
    onBlur={() => { if (typed.trim() !== value) onSave(typed.trim()); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}
function PageNumber({ value, label, hint, onSave }: { value: number | null; label: string; hint: string; onSave: (v: number | null) => void }) {
  const [typed, setTyped] = useState(value?.toString() ?? "");
  useEffect(() => setTyped(value?.toString() ?? ""), [value]);
  const read = () => { const n = parseInt(typed, 10); return n >= 1 && n <= 100000 ? n : null; };
  return <input className="page-box" inputMode="numeric" value={typed} aria-label={label} placeholder={hint} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))}
    onBlur={() => { if (read() !== value) onSave(read()); else setTyped(value?.toString() ?? ""); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}
