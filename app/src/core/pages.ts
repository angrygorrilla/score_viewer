// Which pages are on screen, and where next and back go.

export type Layout = "one" | "two" | "auto";
export interface PageSettings {
  layout: Layout;
  cover: boolean; // the first page stands alone, so left and right pages match the printed book
  turnByOne: boolean; // in two-page view, move on by one page rather than two
}

export const pagesAcross = (layout: Layout, width: number, height: number, count: number): 1 | 2 =>
  layout === "one" || count === 1 ? 1 : layout === "two" ? 2 : width > height * 1.15 ? 2 : 1;

// The pages shown when `first` is the page to start from. null is an empty half.
export function spread(first: number, count: number, across: 1 | 2, s: PageSettings): (number | null)[] {
  if (across === 1) return [first];
  if (s.turnByOne) return [first, first + 1 < count ? first + 1 : null];
  const start = s.cover ? (first === 0 ? -1 : first - ((first - 1) % 2)) : first - (first % 2);
  return [start, start + 1].map((p) => (p >= 0 && p < count ? p : null));
}

// The page to start from after turning once, or null at either end of the score
export function turn(first: number, by: 1 | -1, count: number, across: 1 | 2, s: PageSettings): number | null {
  const shown = spread(first, count, across, s).filter((p): p is number => p !== null);
  if (by === 1) {
    const last = shown[shown.length - 1];
    if (last >= count - 1) return null;
    return across === 2 && s.turnByOne ? shown[0] + 1 : last + 1;
  }
  if (shown[0] === 0) return null;
  const before = shown[0] - 1;
  return across === 2 && !s.turnByOne ? spread(before, count, across, s).find((p) => p !== null)! : before;
}
