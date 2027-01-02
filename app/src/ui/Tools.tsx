// The strip of drawing tools, and the choices for the one in hand.
import type { Visibility } from "../core/marks";
import { Icon } from "./icons";
import { PencilSwitch } from "./PencilSwitch";
import { STAMPS } from "./stamps";

export type Tool = "select" | "pen" | "highlighter" | "eraser" | "text" | "chord" | "stamp";
export interface Hand { tool: Tool | null; pen: Look; highlighter: Look; text: Look; chord: Look; stamp: Look & { id: string } }
interface Look { color: string; size: number }

export const HAND: Hand = {
  tool: null,
  pen: { color: "#C22B2F", size: 0.0042 },
  highlighter: { color: "#FFD93B", size: 0.022 },
  text: { color: "#1D2529", size: 0.022 },
  chord: { color: "#1F4E9E", size: 0.022 },
  stamp: { color: "#1D2529", size: 0.016, id: "repeat-start" },
};
const INKS: [string, string][] = [["#1D2529", "Graphite"], ["#C22B2F", "Red"], ["#1F4E9E", "Blue"], ["#2A7A4B", "Green"], ["#C9640C", "Orange"], ["#7A3E9D", "Purple"]];
const LIGHTS: [string, string][] = [["#FFD93B", "Yellow"], ["#8FE388", "Green"], ["#7CC8FF", "Blue"], ["#FF9EC4", "Pink"], ["#FFB35C", "Orange"]];
const SIZES: Record<"pen" | "highlighter" | "text" | "chord" | "stamp", [number, string][]> = {
  pen: [[0.0024, "Fine"], [0.0042, "Medium"], [0.0075, "Thick"]],
  highlighter: [[0.012, "Narrow"], [0.022, "Medium"], [0.036, "Wide"]],
  text: [[0.016, "Small"], [0.022, "Medium"], [0.034, "Large"]],
  chord: [[0.016, "Small"], [0.022, "Medium"], [0.03, "Large"]],
  stamp: [[0.011, "Small"], [0.016, "Medium"], [0.026, "Large"]],
};
const TOOLS: [Tool, string, string | null][] = [
  ["select", "Select and move", "select"], ["pen", "Pen", "pen"], ["highlighter", "Highlighter", "highlighter"], ["eraser", "Eraser", "eraser"],
  ["text", "Text", "text"], ["chord", "Chord", null], ["stamp", "Music symbols", null],
];

export function Swatches({ value, onPick, light = false }: { value: string | null; onPick: (c: string) => void; light?: boolean }) {
  const colors = light ? LIGHTS : INKS;
  const own = value !== null && !colors.some(([c]) => c === value);
  return (
    <div className="swatches" role="group" aria-label="Colour">
      {colors.map(([c, name]) => <button key={c} type="button" className="swatch" title={name} aria-label={name} aria-pressed={c === value} style={{ background: c }} onClick={() => onPick(c)} />)}
      <label className={`swatch any ${own ? "on" : ""}`} title="Any colour" style={own ? { background: value } : undefined}>
        <input type="color" aria-label="Any colour" value={value ?? "#1D2529"} onChange={(e) => onPick(e.target.value.toUpperCase())} />
      </label>
    </div>
  );
}

export function ToolStrip(p: {
  hand: Hand; setHand: (h: Hand) => void; choices: boolean; setChoices: (open: boolean) => void; undo: (() => void) | null; redo: (() => void) | null;
  fingerDraws: boolean; setFingerDraws: (on: boolean) => void;
  newMarks: Visibility; setNewMarks: (v: Visibility) => void; canShare: boolean;
}) {
  const { hand, setHand } = p;
  // the first tap takes up a tool and shows its choices, which go once it is used. Tapping it again brings the
  // choices back, and once more puts the tool down
  const pick = (tool: Tool) => {
    const plain = tool === "select" || tool === "eraser";
    if (hand.tool !== tool) { p.setChoices(!plain); setHand({ ...hand, tool }); }
    else if (!plain && !p.choices) p.setChoices(true);
    else setHand({ ...hand, tool: null });
  };
  const look = hand.tool && hand.tool !== "select" && hand.tool !== "eraser" ? hand.tool : null;
  const change = (c: Partial<Look & { id: string }>) => look && setHand({ ...hand, [look]: { ...hand[look], ...c } });
  return (
    <div className="tools">
      <div className="strip" role="toolbar" aria-label="Marking tools">
        {TOOLS.map(([t, name, icon]) => (
          <button key={t} type="button" title={name} aria-label={name} aria-pressed={hand.tool === t} onClick={() => pick(t)}>
            {icon ? <Icon name={icon} /> : t === "chord" ? <b className="chord-icon">F♯</b> : <span className="glyph-icon">{"\uE047"}</span>}
          </button>
        ))}
        <hr />
        <button type="button" title="Undo" aria-label="Undo" disabled={!p.undo} onClick={p.undo ?? undefined}><Icon name="undo" /></button>
        <button type="button" title="Redo" aria-label="Redo" disabled={!p.redo} onClick={p.redo ?? undefined}><Icon name="redo" /></button>
        <button type="button" title={p.fingerDraws ? "Fingers draw" : "Fingers turn pages, the pen draws"} aria-label="Draw with a finger"
          className="switch" aria-pressed={p.fingerDraws} onClick={() => p.setFingerDraws(!p.fingerDraws)}><Icon name="finger" /></button>
      </div>
      {p.choices && look && (
        <div className="choices panel" role="group" aria-label={TOOLS.find(([t]) => t === look)![1]}>
          <button type="button" className="shut" aria-label="Hide these choices" onClick={() => p.setChoices(false)}><Icon name="close" /></button>
          {look === "stamp" && STAMPS.map((s) => (
            <div key={s.title} className="stamps" role="group" aria-label={s.title}>
              <h3>{s.title}</h3>
              {s.stamps.map((x) => (
                <button key={x.id} type="button" title={x.label} aria-label={x.label} aria-pressed={hand.stamp.id === x.id} className={x.word ? "word" : x.cover ? "cover" : "glyph"}
                  onClick={() => change({ id: x.id })}>{x.glyph ? <span style={{ translate: `0 ${x.dy}em` }}>{x.glyph}</span> : x.word}</button>
              ))}
            </div>
          ))}
          <Swatches light={look === "highlighter"} value={hand[look].color} onPick={(color) => change({ color })} />
          <div className="sizes" role="group" aria-label="Size">
            {SIZES[look].map(([size, name], i) => <button key={size} type="button" aria-pressed={hand[look].size === size} title={name} aria-label={name} onClick={() => change({ size })}><i style={{ width: 5 + i * 5, height: 5 + i * 5 }} /></button>)}
          </div>
          {p.canShare && <div className="new-marks"><span>New marks are for</span><PencilSwitch label="New marks are for" value={p.newMarks} onChange={p.setNewMarks} /></div>}
        </div>
      )}
    </div>
  );
}
