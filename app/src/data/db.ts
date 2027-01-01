// What this device keeps, in IndexedDB: scores and their PDFs, every mark, and settings.
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { isGone, type LocalMark } from "../core/marks";

export interface Score {
  id: string;
  title: string;
  folder: string;
  part: string | null;
  edition: string;
  size: number;
  from: "group" | "device";
  heldEdition: string | null; // the version of the PDF on this device, if any
  seenAt: number; // when it was last opened, to say which marks are new
}

interface Schema extends DBSchema {
  scores: { key: string; value: Score };
  files: { key: string; value: { id: string; edition: string; data: ArrayBuffer } };
  marks: { key: string; value: LocalMark & { heardAt?: number }; indexes: { score: string } };
  settings: { key: string; value: unknown };
}

export type Db = IDBPDatabase<Schema>;

export const openDb = (name = "score-viewer"): Promise<Db> =>
  openDB<Schema>(name, 1, {
    upgrade(db) {
      db.createObjectStore("scores", { keyPath: "id" });
      db.createObjectStore("files", { keyPath: "id" });
      db.createObjectStore("marks", { keyPath: "id" }).createIndex("score", "score");
      db.createObjectStore("settings");
    },
  });

export async function saveMarks(db: Db, marks: LocalMark[]) {
  const tx = db.transaction("marks", "readwrite");
  for (const m of marks) void (isGone(m) ? tx.store.delete(m.id) : tx.store.put(m));
  tx.commit(); // at once, rather than when the browser gets round to it: the page may be about to close
  await tx.done;
}
