// Who sees a mark. Librarians mark parts with a pencil that is blue at one end and red at the other; here blue is
// for yourself, red is for the group, and bare graphite is for deciding later.
import type { Visibility } from "../core/marks";

export const WHO: Record<Visibility, string> = { private: "Just me", unsorted: "Decide later", shared: "The group" };

export function PencilSwitch({ value, onChange, label, canShare = true, later = true }: {
  value: Visibility | null; onChange: (v: Visibility) => void; label: string; canShare?: boolean; later?: boolean;
}) {
  return (
    <div className="pencil" role="radiogroup" aria-label={label}>
      {(["private", "unsorted", "shared"] as const).filter((v) => later || v !== "unsorted").map((v) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={v} disabled={v !== "private" && !canShare}
          onClick={() => onChange(v)}><span>{WHO[v]}</span></button>
      ))}
    </div>
  );
}
