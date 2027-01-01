import { useEffect, useState, useSyncExternalStore } from "react";
import type { LocalMark } from "../core/marks";
import { Pdf } from "../data/pdf";
import type { Session } from "../data/session";
import { Join, Library } from "./Library";
import { Reader } from "./Reader";
import { Review } from "./Review";

interface Open { id: string; pdf: Pdf; marks: LocalMark[]; sorting: boolean; leaving: boolean }
const scoreInAddress = () => /^#\/score\/([\w-]+)$/.exec(location.hash)?.[1] ?? null;
const home = () => { location.hash = ""; };

export function App({ session }: { session: Session }) {
  useSyncExternalStore(session.subscribe, session.snapshot);
  const [alone, setAlone] = useState(false);
  const [wanted, setWanted] = useState(scoreInAddress);
  const [open, setOpen] = useState<Open | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sortFirst, setSortFirst] = useState(false); // opened from the list only to sort its marks
  useEffect(() => {
    const go = () => setWanted(scoreInAddress());
    addEventListener("hashchange", go);
    return () => removeEventListener("hashchange", go);
  }, []);

  useEffect(() => {
    setProblem(null);
    if (!wanted) { setOpen(null); return; }
    let over = false, pdf: Pdf | undefined;
    void (async () => {
      try {
        const data = await session.file(wanted);
        pdf = await Pdf.open(data);
        const marks = await session.marksOn(wanted);
        if (over) pdf.close();
        else setOpen({ id: wanted, pdf, marks, sorting: sortFirst, leaving: sortFirst });
        setSortFirst(false);
      } catch (e) {
        console.error("Could not open the score", e);
        if (!over) setProblem(/PDF/.test((e as Error).name + (e as Error).message) ? "This file couldn't be read as a PDF." : (e as Error).message);
      }
    })();
    return () => { over = true; pdf?.close(); };
    // sortFirst is only read when a score is opened
    // eslint-disable-next-line
  }, [wanted, session]);

  if (session.serverHere && !session.group && !alone) return <Join session={session} onSkip={() => setAlone(true)} />;
  if (!wanted) return <Library session={session} onSort={(s) => { setSortFirst(true); location.hash = `#/score/${s.id}`; }} />;
  const score = session.scores.find((s) => s.id === wanted);
  if (problem || !score) return <main className="join"><h1>{score?.title ?? "Score not found"}</h1><p>{problem ?? "It isn't in your list. It may have been taken out of the group's folder."}</p><button type="button" className="primary" onClick={home}>Back to scores</button></main>;
  if (open?.id !== wanted) return <main className="join"><p>Opening {score.title}…</p></main>;
  const sort = async (leaving: boolean) => setOpen({ ...open, marks: await session.marksOn(wanted), sorting: true, leaving });
  if (open.sorting) return <Review session={session} score={score} pdf={open.pdf} marks={open.marks}
    onDone={() => { if (open.leaving) home(); else void session.marksOn(wanted).then((marks) => setOpen({ ...open, marks, sorting: false })); }} />;
  return <Reader session={session} score={score} pdf={open.pdf} initial={open.marks} onSort={() => void sort(false)} onClose={(toSort) => (toSort ? void sort(true) : home())} />;
}
