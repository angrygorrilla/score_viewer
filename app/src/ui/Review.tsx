// After playing: decide who sees each mark made along the way.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { bounds, erase, grow, hits, overlaps, setVisibility, type Box, type LocalMark, type Visibility } from "../core/marks";
import type { Score } from "../data/db";
import type { Pdf } from "../data/pdf";
import type { Session } from "../data/session";
import { Icon } from "./icons";
import { PageView } from "./PageView";

export function Review({ session, score, pdf, marks: given, at, of, onDone, onStop }: {
  session: Session; score: Score; pdf: Pdf; marks: LocalMark[];
  at: number; of: number; onDone: () => void; onStop: () => void; // which of several scores this is, to go on to the next, and to stop altogether
}) {
  const [marks, setMarks] = useState(given);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [past, setPast] = useState<LocalMark[][]>([]); // versions to go back to, before anything is sent
  const unsorted = marks.filter((m) => !m.deleted && m.visibility === "unsorted" && m.author === session.me);
  const pages = useMemo(() => [...new Set(given.filter((m) => !m.deleted && m.visibility === "unsorted" && m.author === session.me).map((m) => m.page))].sort((a, b) => a - b), [given, session.me]);
  const list = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const seen = new ResizeObserver(([e]) => setWidth(Math.min(820, e.contentRect.width)));
    seen.observe(list.current!);
    return () => seen.disconnect();
  }, []);
  // nothing leaves the screen until this is finished, so a slip can be undone without the group seeing it
  const finish = async (then = onDone) => {
    const before = new Map(given.map((m) => [m.id, m]));
    await session.save(marks.filter((m) => before.get(m.id) !== m));
    then();
  };
  const left = unsorted.length, sorted = past.length > 0;
  const done = useRef(finish);
  done.current = finish;
  useEffect(() => { if (left === 0 && sorted) { const t = setTimeout(() => void done.current(), 900); return () => clearTimeout(t); } }, [left, sorted]);

  const apply = (to: Visibility | "delete", which: LocalMark[]) => {
    const ids = new Set(which.map((m) => m.id));
    setPast((p) => [...p, marks]);
    setMarks(marks.flatMap((m) => !ids.has(m.id) ? [m] : to === "delete" ? [erase(m, session.device)] : setVisibility(m, to, session.device)));
    setChosen(new Set());
  };
  const picked = unsorted.filter((m) => chosen.has(m.id));
  const those = picked.length ? picked : unsorted;
  const what = picked.length ? `${picked.length} selected` : left === 1 ? "this mark" : `all ${left}`;

  return (
    <div className="review">
      <header className="bar">
        <h1>Who should see your marks?</h1>
        <span className="where">{score.title}{of > 1 && `, ${at + 1} of ${of}`}</span>
        {left > 0 && at + 1 < of && <button type="button" className="labelled" onClick={() => void finish()}>Next score</button>}
        {past.length > 0 && <button type="button" aria-label="Undo" title="Undo" onClick={() => { setMarks(past.at(-1)!); setPast(past.slice(0, -1)); }}><Icon name="undo" /></button>}
        <button type="button" className="labelled" onClick={() => void finish(left ? onStop : onDone)}>{left ? "Decide the rest later" : "Done"}</button>
      </header>
      <div className="sorting" ref={list}>
        {width > 0 && pages.map((p) => <SortPage key={p} pdf={pdf} page={p} width={width} marks={marks.filter((m) => !m.deleted && m.page === p)} unsorted={unsorted.filter((m) => m.page === p)} chosen={chosen} onChoose={setChosen} />)}
      </div>
      <footer className="verdict">
        {left ? <>
          <p>{picked.length ? `${picked.length} of ${left} selected` : `${left} to sort. Tap marks or drag around them, or sort them all at once.`}</p>
          <div>
            <button type="button" className="shared" onClick={() => apply("shared", those)}>Share {what}</button>
            <button type="button" className="private" onClick={() => apply("private", those)}>Keep {what} private</button>
            <button type="button" onClick={() => apply("delete", those)}>Delete {what}</button>
          </div>
        </> : <p>All sorted.</p>}
      </footer>
    </div>
  );
}

function SortPage({ pdf, page, width, marks, unsorted, chosen, onChoose }: {
  pdf: Pdf; page: number; width: number; marks: LocalMark[]; unsorted: LocalMark[]; chosen: Set<string>; onChoose: (c: Set<string>) => void;
}) {
  const ratio = pdf.pages[page].ratio, waiting = new Set(unsorted.map((m) => m.id));
  const from = useRef<[number, number] | null>(null), frame = useRef<HTMLElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const at = (e: ReactPointerEvent): [number, number] => { const r = frame.current!.getBoundingClientRect(); return [(e.clientX - r.left) / width, (e.clientY - r.top) / width]; };
  const up = (e: ReactPointerEvent) => {
    if (!from.current) return;
    const [x, y] = at(e), dragged = box && box.w + box.h > 0.02;
    from.current = null;
    setBox(null);
    if (e.type === "pointercancel") return;
    const next = new Set(chosen);
    if (dragged) for (const m of unsorted) { if (overlaps(bounds(m.content!), box)) next.add(m.id); }
    else {
      const hit = unsorted.filter((m) => hits(m.content!, x, y, 14 / width)).at(-1);
      if (hit && !next.delete(hit.id)) next.add(hit.id);
    }
    onChoose(next);
  };
  return (
    <section ref={frame} aria-label={`Page ${page + 1}`} className="sort-page" style={{ width }}
      onPointerDown={(e) => { from.current = at(e); if (e.pointerType !== "touch") e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (!from.current || e.pointerType === "touch") return; const [x, y] = at(e), [a, b] = from.current; setBox({ x: Math.min(x, a), y: Math.min(y, b), w: Math.abs(x - a), h: Math.abs(y - b) }); }}
      onPointerUp={up} onPointerCancel={up}>
      <PageView pdf={pdf} page={page} scale={width} view={{ x: 0, y: 0, w: 1, h: ratio }} marks={marks} markClass={(m) => (waiting.has(m.id) ? "waiting" : "settled")}>
        {unsorted.map((m) => { const b = grow(bounds(m.content!), 0.006); return <rect key={m.id} className={`to-sort ${chosen.has(m.id) ? "on" : ""}`} x={b.x * 1000} y={b.y * 1000} width={b.w * 1000} height={b.h * 1000} rx="4" />; })}
        {box && <rect className="lasso" x={box.x * 1000} y={box.y * 1000} width={box.w * 1000} height={box.h * 1000} />}
      </PageView>
      <span className="page-number">Page {page + 1}</span>
    </section>
  );
}
