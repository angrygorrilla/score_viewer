// Page-turn pedals are Bluetooth keyboards. Between them, the usual models send the keys below; any other key can
// be learned in the settings.

export type Turn = 1 | -1;
export type Learned = { next: string | null; back: string | null };

const NEXT = ["PageDown", "ArrowRight", "ArrowDown", "Space", "Enter"];
const BACK = ["PageUp", "ArrowLeft", "ArrowUp", "Backspace"];

interface Key { code: string; key: string; repeat: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }

// some pedals give no code, only a key
export const keyName = (e: Key) => e.code || (e.key === " " ? "Space" : e.key);

// Which way a key turns the page. "ignored" is a turning key being held down: it must not scroll the page either.
export function turnFor(e: Key, learned: Learned): Turn | "ignored" | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const name = keyName(e);
  const way: Turn | null = name === learned.next ? 1 : name === learned.back ? -1
    : NEXT.includes(name) ? 1 : BACK.includes(name) ? -1 : null;
  return way !== null && e.repeat ? "ignored" : way;
}
