// The boxes for typing a word or a chord onto the score.
import { useState, type FormEvent } from "react";
import { parseChord } from "../core/chords";

const ROOTS = ["C", "D", "E", "F", "G", "A", "B"];
const KINDS = ["", "m", "7", "m7", "maj7", "dim", "sus4"];

export function ChordEditor({ value, onDone, onCancel }: { value: string; onDone: (t: string) => void; onCancel: () => void }) {
  const [typed, setTyped] = useState(value.replace(/♯/g, "#").replace(/♭/g, "b"));
  const chord = parseChord(typed);
  const at = /^([A-Ga-g]?)([#b]?)([^/]*)(.*)$/.exec(typed) ?? ["", "", "", "", ""];
  const build = (root: string, acc: string, kind: string) => setTyped((root || "C").toUpperCase() + acc + kind + at[4]);
  const submit = (e: FormEvent) => { e.preventDefault(); if (chord) onDone(chord); };
  return (
    <form className="editor chord-editor" onSubmit={submit}>
      <div className="row" role="group" aria-label="Root note">
        {ROOTS.map((r) => <button key={r} type="button" aria-pressed={at[1].toUpperCase() === r} onClick={() => build(r, at[2], at[3])}>{r}</button>)}
      </div>
      <div className="row" role="group" aria-label="Kind of chord">
        {(["#", "b"] as const).map((a) => <button key={a} type="button" aria-label={a === "#" ? "Sharp" : "Flat"} aria-pressed={at[2] === a} onClick={() => build(at[1], at[2] === a ? "" : a, at[3])}>{a === "#" ? "♯" : "♭"}</button>)}
        {KINDS.map((k) => <button key={k} type="button" aria-pressed={at[1] !== "" && at[3] === k} onClick={() => build(at[1], at[2], k)}>{k || "major"}</button>)}
      </div>
      <div className="row">
        <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Chord" placeholder="Type a chord, like F#m7/C#" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <button type="submit" className="primary" disabled={!chord}>{chord ? `Put ${chord}` : "Put chord"}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
      {typed.trim() && !chord && <p className="hint">That isn't a chord this app knows. For other notes, use the text tool.</p>}
    </form>
  );
}

export function TextEditor({ value, onDone, onCancel }: { value: string; onDone: (t: string) => void; onCancel: () => void }) {
  const [typed, setTyped] = useState(value);
  const submit = (e: FormEvent) => { e.preventDefault(); if (typed.trim()) onDone(typed.trim()); };
  return (
    <form className="editor" onSubmit={submit}>
      <textarea autoFocus rows={2} maxLength={500} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Text" placeholder="Write on the score"
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) submit(e); }} />
      <div className="row">
        <button type="submit" className="primary" disabled={!typed.trim()}>Put text</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
