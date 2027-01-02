import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { LocalMark } from "../core/marks";
import { pageRange, songs } from "../core/setlists";
import type { Pdf } from "../data/pdf";
import type { Session } from "../data/session";
import { Shelf } from "../data/shelf";
import { Join, Library } from "./Library";
import { Reader, type Memory } from "./Reader";
import { Review } from "./Review";
import { setAddress, SetView } from "./SetView";
import { HAND } from "./Tools";

// What the address says to show:  #/score/<id>   #/set/<id>   #/set/<id>/<item>
interface Place { score?: string; set?: string; item?: string }
function placeNow(): Place {
  const [, kind, id, item] = /^#\/(score|set)\/([\w-]+)(?:\/([\w-]+))?$/.exec(location.hash) ?? [];
  return kind === "score" ? { score: id } : kind === "set" ? { set: id, item } : {};
}
const readable = (e: unknown) => (/PDF/.test((e as Error).name + (e as Error).message) ? "This file couldn't be read as a PDF." : (e as Error).message);

interface Open { key: string; score: string; pdf: Pdf; marks: LocalMark[] }
interface Sorting { scores: string[]; done: number; then: string }

export function App({ session }: { session: Session }) {
  useSyncExternalStore(session.subscribe, session.snapshot);
  const [alone, setAlone] = useState(false);
  const [place, setPlace] = useState(placeNow);
  const [open, setOpen] = useState<Open | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sorting, setSorting] = useState<Sorting | null>(null);
  const [round, setRound] = useState(0); // goes up to read the marks again, after sorting
  const shelf = useMemo(() => new Shelf((id) => session.file(id)), [session]);
  const memory = useRef<Memory>({ hand: HAND, performing: false, chrome: true, left: null }); // kept from song to song
  const arriving = useRef<"start" | "end">("start"); // turning back from a song opens the one before at its end
  useEffect(() => {
    const go = () => setPlace(placeNow());
    addEventListener("hashchange", go);
    return () => removeEventListener("hashchange", go);
  }, []);

  const set = session.sets.find((s) => s.id === place.set);
  const playing = set ? songs(set, (id) => session.scores.some((s) => s.id === id)) : [];
  const at = playing.findIndex((i) => i.id === place.item);
  const item = at >= 0 ? playing[at] : null;
  const scoreId = place.score ?? item?.score;
  const key = scoreId && `${place.item ?? ""}/${scoreId}/${round}`;
  const beside = [playing[at + 1]?.score, playing[at - 1]?.score].filter((s): s is string => at >= 0 && s !== undefined);
  const besideKey = beside.join();

  useEffect(() => {
    setProblem(null);
    if (!scoreId || !key) {
      setOpen(null);
      if (!sorting) shelf.keep([]);
      // also reached by the browser's own back button, in the middle of anything
      memory.current = { hand: memory.current.hand, performing: false, chrome: true, left: null };
      arriving.current = "start";
      if (document.fullscreenElement) void document.exitFullscreen();
      return;
    }
    let over = false;
    shelf.open(scoreId).then(async (pdf) => {
      const marks = await session.marksOn(scoreId);
      if (!over) setOpen({ key, score: scoreId, pdf, marks });
    }).catch((e) => {
      console.error("Could not open the score", e);
      if (!over) setProblem(readable(e));
    });
    return () => { over = true; };
    // eslint-disable-next-line
  }, [key, shelf, session]);

  // once this song is up, fetch the ones either side. Until the new one is showing, the old one is still on screen
  const [next, setNext] = useState<{ score: string; pdf: Pdf } | null>(null);
  const showing = open?.key === key ? open?.key : null;
  useEffect(() => {
    if (!showing || !scoreId) return;
    shelf.keep([scoreId, ...beside]);
    let over = false;
    setNext(null);
    if (at >= 0 && playing[at + 1]) shelf.open(playing[at + 1].score).then((pdf) => { if (!over) setNext({ score: playing[at + 1].score, pdf }); }, () => {});
    if (at > 0) shelf.open(playing[at - 1].score).catch(() => {});
    return () => { over = true; };
    // eslint-disable-next-line
  }, [showing, besideKey, shelf]);

  // leaving a score or a whole set: first sort whatever was marked along the way
  const leave = (scores: string[], then: string) => {
    const left = [...new Set(scores)].filter((id) => { const s = session.scores.find((x) => x.id === id); return s && session.canShare(s) && session.status[id]?.toSort > 0; });
    if (left.length) setSorting({ scores: left, done: 0, then });
    else location.hash = then;
  };

  if (session.serverHere && !session.group && !alone) return <Join session={session} onSkip={() => setAlone(true)} />;
  if (sorting) {
    const over = () => { setSorting(null); setRound((n) => n + 1); if (location.hash !== sorting.then) location.hash = sorting.then; };
    return <SortOne key={sorting.done} session={session} shelf={shelf} score={sorting.scores[sorting.done]} of={sorting.scores.length} at={sorting.done}
      onDone={() => (sorting.done + 1 < sorting.scores.length ? setSorting({ ...sorting, done: sorting.done + 1 }) : over())} onStop={over} />;
  }
  if (place.set && !place.item && set) return <SetView key={set.id} session={session} set={set} />;
  if (!place.score && !place.set) return <Library session={session} onSort={(s) => setSorting({ scores: [s.id], done: 0, then: "" })} />;

  const score = session.scores.find((s) => s.id === scoreId);
  const home = place.set && set ? setAddress(set.id) : "";
  if (problem || !score) {
    const on = playing[at + 1];
    return (
      <main className="join">
        <h1>{score?.title ?? (place.set ? "Setlist or song not found" : "Score not found")}</h1>
        <p>{problem ?? "It isn't in your list. It may have been taken out by someone in the group."}</p>
        {problem && on && set && <button type="button" className="primary" onClick={() => location.replace(setAddress(set.id, on.id))}>Next song</button>}
        <button type="button" onClick={() => { location.hash = home; }}>{home ? "Back to the setlist" : "Back to scores"}</button>
      </main>
    );
  }
  // from one song to the next, the last one stays up until the new one is ready
  const shown = open && (open.key === key || (place.set && open.key.split("/")[0])) ? open : null;
  if (!shown) return <main className="join"><p>Opening {score.title}…</p></main>;
  const shownScore = session.scores.find((s) => s.id === shown.score) ?? score;
  const shownAt = shown.key === key ? at : playing.findIndex((i) => i.id === shown.key.split("/")[0]);
  const shownItem = shownAt >= 0 ? playing[shownAt] : null;
  const title = (i: { score: string } | undefined) => session.scores.find((s) => s.id === i?.score)?.title ?? null;
  const goTo = (i: number, where: "start" | "end") => { if (playing[i] && set) { arriving.current = where; memory.current.left = null; location.replace(setAddress(set.id, playing[i].id)); } };
  const coming = next && playing[shownAt + 1]?.score === next.score ? { pdf: next.pdf, range: pageRange(playing[shownAt + 1], next.pdf.count) } : null;
  return <Reader key={shown.key} session={session} score={shownScore} pdf={shown.pdf} initial={shown.marks} memory={memory.current} song={shown.key.replace(/\/\d+$/, "")}
    range={pageRange(shownItem, shown.pdf.count)} arriving={arriving.current}
    set={set && shownItem ? { name: set.name, at: shownAt, songs: playing.map((i) => ({ id: i.id, title: title(i)!, note: i.note })), note: shownItem.note, next: title(playing[shownAt + 1]), coming, goTo } : null}
    onSort={() => setSorting({ scores: [shown.score], done: 0, then: location.hash })}
    onClose={() => leave(set && shownItem ? playing.map((i) => i.score) : [shown.score], home)} />;
}

function SortOne({ session, shelf, score: id, at, of, onDone, onStop }: { session: Session; shelf: Shelf; score: string; at: number; of: number; onDone: () => void; onStop: () => void }) {
  const [ready, setReady] = useState<{ pdf: Pdf; marks: LocalMark[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let over = false;
    Promise.all([shelf.open(id), session.marksOn(id)]).then(([pdf, marks]) => { if (!over) setReady({ pdf, marks }); }, (e) => { if (!over) setProblem(readable(e)); });
    return () => { over = true; };
  }, [id, session, shelf]);
  const score = session.scores.find((s) => s.id === id);
  if (problem || !score) return <main className="join"><h1>{score?.title ?? "Score not found"}</h1><p>{problem}</p><button type="button" className="primary" onClick={onDone}>Go on</button></main>;
  if (!ready) return <main className="join"><p>Opening {score.title}…</p></main>;
  return <Review session={session} score={score} pdf={ready.pdf} marks={ready.marks} at={at} of={of} onDone={onDone} onStop={onStop} />;
}
