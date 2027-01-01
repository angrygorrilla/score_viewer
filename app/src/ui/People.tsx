// Whose marks to show on the score.
import type { LocalMark } from "../core/marks";
import type { Session } from "../data/session";

export function People({ session, marks }: { session: Session; marks: LocalMark[] }) {
  const { settings } = session;
  const count = new Map<string, number>();
  for (const m of marks) if (m.author !== session.me) count.set(m.author, (count.get(m.author) ?? 0) + 1);
  const generated = marks.filter((m) => m.origin === "generated").length, here = new Set(marks.map((m) => m.id));
  const hidden = settings.hiddenMarks.filter((id) => here.has(id));
  return <>
    <h2>Marks on this score</h2>
    {!count.size && <p className="hint">{session.group ? "Nobody else has shared a mark on this score yet." : "Join a group to see other people's marks."}</p>}
    {[...count].map(([who, n]) => (
      <label key={who} className="check"><input type="checkbox" checked={!settings.hiddenPeople.includes(who)}
        onChange={(e) => session.set({ hiddenPeople: e.target.checked ? settings.hiddenPeople.filter((p) => p !== who) : [...settings.hiddenPeople, who] })} />
        {session.nameOf(who)}<span>{n}</span></label>
    ))}
    {generated > 0 && <label className="check"><input type="checkbox" checked={!settings.hideGenerated} onChange={(e) => session.set({ hideGenerated: !e.target.checked })} />Generated chords<span>{generated}</span></label>}
    {hidden.length > 0 && <button type="button" onClick={() => session.set({ hiddenMarks: settings.hiddenMarks.filter((id) => !here.has(id)) })}>Show the {hidden.length} {hidden.length === 1 ? "mark" : "marks"} I hid</button>}
  </>;
}
