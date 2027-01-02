import { useEffect, useState } from "react";
import { keyName } from "../core/keys";
import type { Layout } from "../core/pages";
import type { Session } from "../data/session";
import { PencilSwitch } from "./PencilSwitch";

const LAYOUTS: [Layout, string][] = [["auto", "Automatic"], ["one", "One page"], ["two", "Two pages"]];

export function SettingsPanel({ session }: { session: Session }) {
  const s = session.settings;
  const [learning, setLearning] = useState<"next" | "back" | null>(null);
  useEffect(() => {
    if (!learning) return;
    const hear = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.repeat || ["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      if (e.key !== "Escape") {
        const other = learning === "next" ? "back" : "next", name = keyName(e);
        session.set({ learned: { ...s.learned, [learning]: name, [other]: s.learned[other] === name ? null : s.learned[other] } as typeof s.learned });
      }
      setLearning(null);
    };
    window.addEventListener("keydown", hear, true);
    return () => window.removeEventListener("keydown", hear, true);
  }, [learning, s, session]);
  const check = (key: "cover" | "turnByOne" | "trim" | "fingerDraws", label: string, hint?: string) => (
    <label className="check"><input type="checkbox" checked={s[key]} onChange={(e) => session.set({ [key]: e.target.checked })} /><span className="what">{label}{hint && <small>{hint}</small>}</span></label>
  );
  return <>
    <h2>Pages</h2>
    <div className="choice" role="radiogroup" aria-label="Pages side by side">
      {LAYOUTS.map(([v, label]) => <button key={v} type="button" role="radio" aria-checked={s.layout === v} onClick={() => session.set({ layout: v })}>{label}</button>)}
    </div>
    {check("cover", "First page on its own", "So left and right pages match the printed book")}
    {check("turnByOne", "Turn one page at a time", "When two pages are showing")}
    {check("trim", "Trim the margins", "Makes the music larger. The file isn't changed")}
    <h2>Pedal</h2>
    <p className="hint">Most Bluetooth pedals work once they are paired with this device. If yours doesn't, teach it here.</p>
    {(["next", "back"] as const).map((w) => (
      <div key={w} className="learn" data-learning={learning === w || undefined}><span>{w === "next" ? "Next page" : "Previous page"}</span>
        <button type="button" onClick={() => setLearning(learning === w ? null : w)}>{learning === w ? "Press the pedal now" : s.learned[w] ? `Learned: ${s.learned[w]}` : "Teach"}</button>
        {s.learned[w] && !learning && <button type="button" onClick={() => session.set({ learned: { ...s.learned, [w]: null } })}>Forget</button>}</div>
    ))}
    <h2>Marking</h2>
    {check("fingerDraws", "Draw with a finger", "When off, only a pen or mouse draws, and fingers turn pages")}
    {session.group && <div className="new-marks"><span>New marks are for</span><PencilSwitch label="New marks are for" value={s.newMarks} onChange={(newMarks) => session.set({ newMarks })} /></div>}
  </>;
}
