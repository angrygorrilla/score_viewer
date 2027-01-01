// The marks on the score that is open, with undo and redo.
import { erase, type Content, type LocalMark } from "../core/marks";

interface Step { id: string; page: number; before: Content | null; after: Content | null } // null: not there

export class MarkBook {
  private marks = new Map<string, LocalMark>();
  private undos: Step[][] = [];
  private redos: Step[][] = [];

  constructor(marks: LocalMark[], private device: string, private save: (changed: LocalMark[]) => void) {
    for (const m of marks) this.marks.set(m.id, m);
  }

  // in the order they were made, so a later mark lies over an earlier one
  get shown(): LocalMark[] {
    return [...this.marks.values()].filter((m) => !m.deleted).sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));
  }
  get(id: string) { return this.marks.get(id); }
  get canUndo() { return this.undos.length > 0; }
  get canRedo() { return this.redos.length > 0; }

  // Store new versions of marks as one step to undo. Undo brings back what a mark looked like, but never changes who
  // sees it: taking a mark back from the group is its own action (setVisibility).
  commit(changed: LocalMark[], undoable = true) {
    if (!changed.length) return;
    if (undoable) {
      this.undos.push(changed.map((m) => ({ id: m.id, page: m.page, before: this.marks.get(m.id)?.content ?? null, after: m.content })));
      if (this.undos.length > 200) this.undos.shift();
      this.redos = [];
    }
    this.put(changed);
  }

  undo() { this.replay(this.undos, this.redos, "before"); }
  redo() { this.replay(this.redos, this.undos, "after"); }

  // marks that changed elsewhere
  heard(changed: LocalMark[]) { for (const m of changed) this.marks.set(m.id, m); }

  private replay(from: Step[][], to: Step[][], which: "before" | "after") {
    const steps = from.pop();
    if (!steps) return;
    const changed: LocalMark[] = [];
    for (const s of steps) {
      const now = this.marks.get(s.id);
      if (!now) continue;
      const want = s[which];
      if (want === null) { if (!now.deleted) changed.push(erase(now, this.device)); continue; }
      changed.push({ ...now, content: want, deleted: false, rev: now.rev + 1, device: this.device, dirty: now.dirty || now.visibility === "shared" });
    }
    to.push(steps);
    this.put(changed);
  }

  private put(changed: LocalMark[]) {
    for (const m of changed) this.marks.set(m.id, m);
    this.save(changed);
  }
}
