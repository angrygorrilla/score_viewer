// What can be done with the marks that are selected.
import type { Content, LocalMark, Visibility } from "../core/marks";
import type { Session } from "../data/session";
import { Icon } from "./icons";
import { PencilSwitch } from "./PencilSwitch";
import { Swatches } from "./Tools";

export function SelectionBar({ session, marks, canShare, onSee, onRemove, onChange, onClose, onWrite, onHide, onCopy, onTakeDown }: {
  session: Session; marks: LocalMark[]; canShare: boolean; onSee: (v: Visibility) => void; onRemove: () => void; onChange: (f: (c: Content) => Content) => void;
  onClose: () => void; onWrite: () => void; onHide: () => void; onCopy: () => void; onTakeDown: () => void;
}) {
  const mine = marks.filter((m) => m.author === session.me), theirs = marks.length - mine.length;
  const same = <T,>(f: (m: LocalMark) => T) => (new Set(mine.map(f)).size === 1 ? f(mine[0]) : null);
  const resize = (by: number) => onChange((c) => ({ ...c, size: Math.min(0.2, Math.max(0.001, c.size * by)) }));
  return (
    <div className="selection panel" role="toolbar" aria-label="Selected marks">
      {mine.length > 0 ? <>
        <PencilSwitch label="Who sees the selected marks" value={same((m) => m.visibility)} onChange={onSee} canShare={canShare} />
        <Swatches value={same((m) => m.content!.color)} onPick={(color) => onChange((c) => ({ ...c, color }))} light={same((m) => m.content!.type) === "highlight"} />
        <button type="button" title="Smaller" aria-label="Smaller" onClick={() => resize(1 / 1.2)}><small>A</small></button>
        <button type="button" title="Bigger" aria-label="Bigger" onClick={() => resize(1.2)}><big>A</big></button>
        {marks.length === 1 && "text" in marks[0].content! && <button type="button" title="Change the words" aria-label="Change the words" onClick={onWrite}><Icon name="text" /></button>}
        <button type="button" title="Delete" aria-label="Delete" onClick={onRemove}><Icon name="trash" /></button>
        {theirs > 0 && <span className="hint">{theirs} of these {theirs === 1 ? "is" : "are"} someone else's, and will stay as {theirs === 1 ? "it is" : "they are"}.</span>}
      </> : <>
        <span>Marked by {[...new Set(marks.map((m) => session.nameOf(m.author)))].join(" and ")}</span>
        <button type="button" className="labelled" onClick={onHide}><Icon name="hide" />Hide for me</button>
        <button type="button" className="labelled" onClick={onCopy}><Icon name="copy" />Copy to mine</button>
        {session.isLeader && <button type="button" className="labelled danger" onClick={onTakeDown}><Icon name="trash" />Remove for everyone</button>}
      </>}
      <button type="button" aria-label="Done" title="Done" onClick={onClose}><Icon name="close" /></button>
    </div>
  );
}
