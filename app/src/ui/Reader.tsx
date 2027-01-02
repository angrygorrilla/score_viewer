// The open score: turning pages, and marking them.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { keyName, turnFor } from "../core/keys";
import { bounds, edit, erase, grow, hits, joins, moved, newMark, overlaps, rubbed, setVisibility, type Box, type Content, type LocalMark, type Point, type Visibility } from "../core/marks";
import { pagesAcross, spread, turn } from "../core/pages";
import { MarkBook } from "../data/book";
import type { Score } from "../data/db";
import type { Pdf } from "../data/pdf";
import type { Session } from "../data/session";
import { ChordEditor, TextEditor } from "./Editors";
import { Icon } from "./icons";
import { linePath, penPath } from "./MarkShape";
import { PageView } from "./PageView";
import { People } from "./People";
import { SelectionBar } from "./SelectionBar";
import { SettingsPanel } from "./Settings";
import { ToolStrip, type Hand } from "./Tools";

const GAP = 6; // between two pages
const MAX_ZOOM = 5;
const PALM_MS = 600; // after the pen leaves the page, how long touches are taken for a resting hand
const REST = { z: 1, x: 0, y: 0 };

// What carries over from one song to the next
// and the page it was left at, to come back to after sorting marks
export interface Memory { hand: Hand; performing: boolean; chrome: boolean; left: { song: string; page: number } | null }
// The setlist being played, if there is one
export interface Playing {
  name: string; at: number; songs: { id: string; title: string; note: string }[]; note: string; next: string | null;
  coming: { pdf: Pdf; range: [number, number] } | null; // the next song, once it has been opened
  goTo: (song: number, where: "start" | "end") => void;
}

interface Spot { page: number; x: number; y: number }
type Gesture =
  | { kind: "draw"; id: number; page: number; points: Point[]; path: SVGPathElement; what: "stroke" | "highlight" }
  | { kind: "erase"; id: number }
  | { kind: "move"; id: number; from: Spot }
  | { kind: "box"; id: number; from: Spot }
  | { kind: "browse"; id: number; x: number; y: number; at: number; zoom: typeof REST }
  | { kind: "pinch"; zoom: typeof REST; far: number; mid: [number, number] };

export function Reader({ session, score, pdf, initial, memory, song, range: [low, high], arriving, set, onClose, onSort }: {
  session: Session; score: Score; pdf: Pdf; initial: LocalMark[]; memory: Memory; song: string; onClose: () => void; onSort: () => void;
  range: [number, number]; arriving: "start" | "end"; set: Playing | null;
}) {
  const { settings } = session;
  const [, redraw] = useState(0);
  const again = useCallback(() => redraw((n) => n + 1), []);
  const book = useMemo(() => new MarkBook(initial, session.device, (m) => { void session.save(m); }), [initial, session]);
  const [first, setFirst] = useState(() => (memory.left?.song === song ? Math.min(high, Math.max(low, memory.left.page)) : arriving === "end" ? high : low));
  const [hand, setHand] = useState<Hand>(memory.hand);
  const [choices, setChoices] = useState(false); // the colours and sizes for the tool in hand
  const [chrome, setChrome] = useState(memory.chrome);
  const [performing, setPerforming] = useState(memory.performing);
  useEffect(() => { Object.assign(memory, { hand, performing, chrome, left: { song, page: first } }); }, [memory, hand, performing, chrome, song, first]);
  const [panel, setPanel] = useState<"people" | "settings" | "songs" | null>(null);
  const [zoom, setZoom] = useState(REST);
  const [sharpness, setSharpness] = useState(1);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [draft, showDraft] = useState<Map<string, Content | null>>(new Map()); // how marks look while being moved or rubbed out
  const draftNow = useRef(draft); // the same, without waiting for React to draw it
  const setDraft = (d: typeof draft) => { draftNow.current = d; showDraft(d); };
  const [box, setBox] = useState<(Box & { page: number }) | null>(null);
  const [writing, setWriting] = useState<(Spot & { kind: "text" | "chord"; id?: string; value: string; left: number; top: number }) | null>(null);
  const [told, setTold] = useState<string | null>(null);

  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const seen = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    seen.observe(stage.current!);
    return () => seen.disconnect();
  }, []);

  // ---- pages ----
  // a setlist may want only some of the pages, and the rules in pages.ts count from the first one shown
  const count = high - low + 1;
  const across = pagesAcross(settings.layout, size.w, size.h, count);
  const spreadAt = (p: number) => spread(p - low, count, across, settings).map((q) => (q === null ? null : q + low));
  const turned = (way: 1 | -1) => { const to = turn(first - low, way, count, across, settings); return to === null ? null : to + low; };
  const pages = spreadAt(first);
  const [trims, setTrims] = useState<Record<number, Box>>({});
  const near = [...pages, turned(1), turned(-1)].flatMap((p) => (p === null ? [] : spreadAt(p))).filter((p): p is number => p !== null);
  const nearKey = [...new Set(near)].join();
  useEffect(() => {
    if (!settings.trim) return;
    for (const p of nearKey.split(",").map(Number)) void pdf.inkBox(p).then((b) => setTrims((t) => (t[p] ? t : { ...t, [p]: b })), () => {});
  }, [pdf, nearKey, settings.trim]);
  const viewOf = (p: number): Box => (settings.trim && trims[p]) || { x: 0, y: 0, w: 1, h: pdf.pages[p].ratio };
  const fit = (views: Box[], n: 1 | 2) => Math.max(1, Math.min(...views.flatMap((v) => [(size.w - GAP * (n - 1)) / n / v.w, size.h / v.h])));
  const fitPages = (group: (number | null)[]) => fit(group.filter((p): p is number => p !== null).map(viewOf), across);
  const scale = fitPages(pages);
  const ready = size.w > 0 && (!settings.trim || pages.every((p) => p === null || trims[p]));

  // have the pages either side drawn before they are wanted
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => {
      for (const way of [1, -1] as const) {
        const to = turned(way);
        if (to === null) continue;
        const next = spreadAt(to);
        for (const p of next) if (p !== null) void pdf.picture(p, fitPages(next) * Math.min(devicePixelRatio || 1, 3)).catch(() => {});
      }
    }, 60);
    return () => clearTimeout(t);
  });

  // on the last page, the next song's first pages are drawn too, at the size they will have
  const ending = turned(1) === null, coming = ending ? set?.coming : null;
  useEffect(() => {
    if (!coming || !size.w) return;
    const [a, b] = coming.range, n = pagesAcross(settings.layout, size.w, size.h, b - a + 1);
    const shown = spread(0, b - a + 1, n, settings).filter((p): p is number => p !== null).map((p) => p + a);
    void Promise.all(shown.map((p) => settings.trim ? coming.pdf.inkBox(p) : { x: 0, y: 0, w: 1, h: coming.pdf.pages[p].ratio }))
      .then((views) => { for (const p of shown) void coming.pdf.picture(p, fit(views, n) * Math.min(devicePixelRatio || 1, 3)).catch(() => {}); }, () => {});
    // eslint-disable-next-line
  }, [coming?.pdf, ending, size, settings]);

  const go = (way: 1 | -1) => {
    const to = turned(way);
    if (to === null) { set?.goTo(set.at + way, way === 1 ? "start" : "end"); return; }
    setFirst(to); setZoom(REST); setSharpness(1); setChosen(new Set()); setWriting(null);
  };

  // ---- marks ----
  const canShare = session.canShare(score);
  const mine = (m: LocalMark) => m.author === session.me;
  const hidden = (m: LocalMark) => !mine(m) && (settings.hiddenPeople.includes(m.author) || settings.hiddenMarks.includes(m.id)) || (settings.hideGenerated && m.origin === "generated");
  const visible = book.shown.filter((m) => !hidden(m));
  const looks = visible.flatMap((m) => {
    if (!draft.has(m.id)) return [m];
    const c = draft.get(m.id)!;
    return c ? [{ ...m, content: c }] : [];
  });
  const toSort = book.shown.filter((m) => m.visibility === "unsorted" && mine(m)).length;
  const last = useRef<{ id: string; at: number } | null>(null);
  const commit = (changed: LocalMark[], undoable = true) => { book.commit(changed, undoable); again(); };

  const add = (page: number, content: Content) => {
    const now = Date.now(), visibility: Visibility = canShare ? settings.newMarks : "private";
    const before = last.current && book.get(last.current.id);
    if (before && before.visibility === visibility && joins(before, last.current!.at, page, content, now) && "strokes" in content && "strokes" in before.content!)
      commit([edit(before, { ...before.content, strokes: [...before.content.strokes, ...content.strokes] }, session.device)]);
    else {
      const m = newMark({ score: score.id, page, edition: score.edition, author: session.me, device: session.device, visibility, content }, now);
      commit([m]);
      last.current = { id: m.id, at: now };
    }
    last.current!.at = now;
  };

  useEffect(() => {
    session.onMarks = (changed) => {
      const here = changed.filter((m) => m.score === score.id);
      if (!here.length) return;
      book.heard(here);
      again();
      const fresh = here.filter((m) => !m.deleted && m.author !== session.me);
      if (fresh.length) {
        const who = [...new Set(fresh.map((m) => session.nameOf(m.author)))].join(" and ");
        const where = [...new Set(fresh.map((m) => m.page + 1))].sort((a, b) => a - b);
        setTold(`${who} added ${fresh.length === 1 ? "a mark" : `${fresh.length} marks`} on page ${where.slice(0, 4).join(", ")}${where.length > 4 ? " and others" : ""}`);
      }
    };
    return () => { session.onMarks = null; };
  }, [session, score.id, book, again]);
  useEffect(() => { void session.seen(score.id); return () => { void session.seen(score.id); }; }, [session, score.id]);
  useEffect(() => {
    const moved = score.from === "group" ? initial.filter((m) => !m.deleted && m.edition !== score.edition).length : 0;
    if (moved) setTold(`The PDF has been replaced since ${moved === 1 ? "one mark was" : `${moved} marks were`} made. Check that they are still in the right place.`);
  }, [initial, score.from, score.edition]);
  useEffect(() => { if (!told) return; const t = setTimeout(() => setTold(null), 7000); return () => clearTimeout(t); }, [told]);

  // ---- keys and pedals ----
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (document.querySelector("[data-learning]")) return; // the settings are waiting to learn a pedal's key
    const t = e.target as HTMLElement;
    if (t.closest?.("input, textarea, select, .panel, .editor")) { if (e.key === "Escape") { setPanel(null); setWriting(null); } return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) book.redo(); else book.undo(); again(); return; }
    if (e.key === "Escape") { if (performing) stopPerforming(); else { setPanel(null); setChosen(new Set()); setHand((h) => ({ ...h, tool: null })); } return; }
    if (e.key === "Delete" && chosen.size) { remove(); return; }
    // someone working the buttons by keyboard needs Enter and Space; a pedal never leaves a button focused (see below)
    if (!performing && t.closest?.("button") && ["Enter", "Space"].includes(keyName(e))) return;
    const way = turnFor(e, settings.learned);
    if (way === null) return;
    e.preventDefault();
    if (way !== "ignored") go(way);
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current(e);
    // a tapped button keeps the focus, and a pedal that sends Enter would press it again
    const up = (e: MouseEvent) => { if (e.detail > 0 && document.activeElement instanceof HTMLButtonElement) document.activeElement.blur(); };
    addEventListener("keydown", down, true);
    addEventListener("click", up);
    return () => { removeEventListener("keydown", down, true); removeEventListener("click", up); };
  }, []);

  // ---- staying awake, and performing ----
  useEffect(() => {
    let lock: WakeLockSentinel | undefined, over = false;
    const hold = () => { if (!document.hidden) void navigator.wakeLock?.request("screen").then((l) => { if (over) void l.release(); else lock = l; }, () => {}); };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => { over = true; document.removeEventListener("visibilitychange", hold); void lock?.release(); };
  }, []);
  const perform = () => {
    setPerforming(true); setChrome(false); setPanel(null); setTold(null); setChosen(new Set()); setWriting(null); setHand((h) => ({ ...h, tool: null }));
    void document.documentElement.requestFullscreen?.().catch(() => {});
  };
  const stopPerforming = () => { setPerforming(false); setChrome(true); if (document.fullscreenElement) void document.exitFullscreen(); };

  // ---- hands on the page ----
  const pointers = useRef(new Map<number, [number, number]>());
  const gesture = useRef<Gesture | null>(null);
  const penAt = useRef(-1e9);
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;

  // where on which page a point of the screen is. `on` keeps a stroke on the page it started on
  const spot = (x: number, y: number, on?: number): Spot | null => {
    for (const el of stage.current!.querySelectorAll<HTMLElement>(on === undefined ? ".sheet" : `.sheet[data-page="${on}"]`)) {
      const r = el.getBoundingClientRect(), v = el.parentElement!.getBoundingClientRect();
      if (on !== undefined || (x >= v.left && x <= v.right && y >= v.top && y <= v.bottom))
        return { page: Number(el.dataset.page), x: (x - r.left) / r.width, y: (y - r.top) / r.width };
    }
    return null;
  };
  const slack = (touch: boolean) => (touch ? 14 : 7) / (scale * zoomNow.current.z);

  const clamp = (z: typeof REST): typeof REST => {
    const k = Math.min(MAX_ZOOM, Math.max(1, z.z));
    if (k < 1.03) return REST;
    const lim = (n: number, len: number) => Math.min(0, Math.max(len * (1 - k), n));
    return { z: k, x: lim(z.x, size.w), y: lim(z.y, size.h) };
  };
  const sharpen = () => setSharpness(Math.min(3, Math.ceil(zoomNow.current.z)));

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()], r = stage.current!.getBoundingClientRect();
    gesture.current = { kind: "pinch", zoom: zoomNow.current, far: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top] };
  };
  const dropGesture = () => {
    const g = gesture.current;
    if (g?.kind === "draw") g.path.remove();
    gesture.current = null;
    setDraft(new Map()); setBox(null);
  };

  const down = (e: ReactPointerEvent) => {
    if (e.button > 0 && e.pointerType === "mouse") return;
    const touch = e.pointerType === "touch";
    if (e.pointerType === "pen") {
      penAt.current = e.timeStamp;
      if (!settings.penSeen) { session.set({ penSeen: true, fingerDraws: false }); if (hand.tool) setTold("Pen found. It draws now, and your fingers turn pages."); }
    }
    if (touch && e.timeStamp - penAt.current < PALM_MS) return;
    stage.current!.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (touch && pointers.current.size === 2) { dropGesture(); startPinch(); return; }
    if (gesture.current) return;

    const tool = performing ? null : hand.tool, at = spot(e.clientX, e.clientY);
    const works = tool && at && (!touch || settings.fingerDraws || tool === "select");
    if (!works) { gesture.current = { kind: "browse", id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, zoom: zoomNow.current }; return; }
    setTold(null); setChoices(false);
    if (tool === "pen" || tool === "highlighter") {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      const what = tool === "pen" ? "stroke" : "highlight", look = hand[tool];
      if (what === "stroke") path.setAttribute("fill", look.color);
      else for (const [k, v] of Object.entries({ fill: "none", stroke: look.color, "stroke-width": look.size * 1000, "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(k, String(v));
      stage.current!.querySelector(`.sheet[data-page="${at.page}"] .${what === "stroke" ? "ink" : "highlights"}`)!.append(path);
      gesture.current = { kind: "draw", id: e.pointerId, page: at.page, points: [], path, what };
      drawOn(e.nativeEvent);
    } else if (tool === "eraser") { gesture.current = { kind: "erase", id: e.pointerId }; rub(e.nativeEvent); }
    else if (tool === "select") {
      const hit = visible.filter((m) => m.page === at.page && hits(m.content!, at.x, at.y, slack(touch))).at(-1);
      if (!hit) { setChosen(new Set()); gesture.current = { kind: "box", id: e.pointerId, from: at }; return; }
      if (!chosen.has(hit.id)) setChosen(new Set([hit.id]));
      gesture.current = { kind: "move", id: e.pointerId, from: at };
    } else gesture.current = { kind: "browse", id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, zoom: zoomNow.current };
  };

  const drawOn = (e: PointerEvent) => {
    const g = gesture.current;
    if (g?.kind !== "draw") return;
    const all = e.getCoalescedEvents?.() ?? [];
    for (const c of all.length ? all : [e]) {
      const s = spot(c.clientX, c.clientY, g.page)!, before = g.points.at(-1);
      // mice and fingers report no useful pressure
      const p = c.pointerType === "pen" && c.pressure > 0 ? c.pressure : 0.5;
      if (!before || Math.hypot(s.x - before[0], s.y - before[1]) > 0.0004) g.points.push([round(s.x), round(s.y), Math.round(p * 100) / 100]);
    }
    g.path.setAttribute("d", g.what === "stroke" ? penPath(g.points, hand.pen.size, false) : linePath(g.points));
  };
  const rub = (e: PointerEvent) => {
    const at = spot(e.clientX, e.clientY);
    if (!at) return;
    const made = new Map(draftNow.current);
    let touched = false;
    for (const m of visible) {
      if (m.page !== at.page || !mine(m)) continue;
      const now = made.has(m.id) ? made.get(m.id)! : m.content!;
      const after = now && rubbed(now, at.x, at.y, slack(e.pointerType === "touch"));
      if (after !== now) { made.set(m.id, after); touched = true; }
    }
    if (touched) setDraft(made);
  };

  const move = (e: ReactPointerEvent) => {
    if (e.pointerType === "pen") penAt.current = e.timeStamp;
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch") {
      const [a, b] = [...pointers.current.values()];
      if (!b) return;
      const r = stage.current!.getBoundingClientRect();
      const k = Math.min(MAX_ZOOM, Math.max(1, g.zoom.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / g.far));
      const mx = (a[0] + b[0]) / 2 - r.left, my = (a[1] + b[1]) / 2 - r.top;
      setZoom(clamp({ z: k, x: mx - (g.mid[0] - g.zoom.x) * k / g.zoom.z, y: my - (g.mid[1] - g.zoom.y) * k / g.zoom.z }));
      return;
    }
    if (g.id !== e.pointerId) return;
    if (g.kind === "draw") drawOn(e.nativeEvent);
    else if (g.kind === "erase") rub(e.nativeEvent);
    else if (g.kind === "browse") { if (g.zoom.z > 1) setZoom(clamp({ ...g.zoom, x: g.zoom.x + e.clientX - g.x, y: g.zoom.y + e.clientY - g.y })); }
    else {
      const at = spot(e.clientX, e.clientY, g.from.page)!;
      if (g.kind === "box") setBox({ page: g.from.page, x: Math.min(at.x, g.from.x), y: Math.min(at.y, g.from.y), w: Math.abs(at.x - g.from.x), h: Math.abs(at.y - g.from.y) });
      else {
        const dx = at.x - g.from.x, dy = at.y - g.from.y;
        if (Math.hypot(dx, dy) * scale * zoomNow.current.z < 5 && !draftNow.current.size) return;
        setDraft(new Map(visible.filter((m) => chosen.has(m.id) && mine(m)).map((m) => [m.id, moved(m.content!, dx, dy)])));
      }
    }
  };

  const up = (e: ReactPointerEvent) => {
    if (e.pointerType === "pen") penAt.current = e.timeStamp;
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch") { if (!pointers.current.size) { gesture.current = null; sharpen(); } return; }
    if (g.id !== e.pointerId) return;
    gesture.current = null;
    if (e.type === "pointercancel") { gesture.current = g; dropGesture(); return; }
    if (g.kind === "draw") {
      // the finished mark takes its place in the same frame
      requestAnimationFrame(() => g.path.remove());
      if (g.points.length) add(g.page, { type: g.what, strokes: [g.points], ...(g.what === "stroke" ? hand.pen : hand.highlighter) });
    } else if (g.kind === "erase" || g.kind === "move") {
      const done = draftNow.current;
      setDraft(new Map());
      commit([...done].flatMap(([id, c]) => { const m = book.get(id); return m ? [c ? edit(m, c, session.device) : erase(m, session.device)] : []; }));
    } else if (g.kind === "box") {
      if (box && box.w + box.h > 0.01) setChosen(new Set(visible.filter((m) => m.page === box.page && overlaps(bounds(m.content!), box)).map((m) => m.id)));
      setBox(null);
    } else browseEnd(e, g);
  };

  const browseEnd = (e: ReactPointerEvent, g: Extract<Gesture, { kind: "browse" }>) => {
    const dx = e.clientX - g.x, dy = e.clientY - g.y, ms = e.timeStamp - g.at;
    if (g.zoom.z === 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && ms < 700) { go(dx < 0 ? 1 : -1); return; }
    if (Math.hypot(dx, dy) > 12 || ms > 600) return;
    const at = spot(e.clientX, e.clientY), tool = performing ? null : hand.tool;
    if (tool) {
      if (!at || (e.pointerType === "touch" && !settings.fingerDraws)) return;
      if (tool === "stamp") add(at.page, { type: "stamp", x: round(at.x), y: round(at.y), size: hand.stamp.size, color: hand.stamp.color, stamp: hand.stamp.id });
      if (tool === "text" || tool === "chord") {
        const on = visible.filter((m) => m.page === at.page && mine(m) && m.content!.type === tool && hits(m.content!, at.x, at.y, slack(true))).at(-1);
        write(at, tool, on, e.clientX, e.clientY);
      }
      return;
    }
    // reading: the sides turn the page, and the middle shows or hides the controls
    const r = stage.current!.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    if (x < 0.3) go(-1);
    else if (x > 0.7) go(1);
    else if (performing) setTold((t) => (t ? null : "performing"));
    else setChrome((c) => !c);
  };

  const write = (at: Spot, kind: "text" | "chord", on: LocalMark | undefined, x: number, y: number) => {
    const r = stage.current!.getBoundingClientRect();
    setWriting({ ...at, kind, id: on?.id, value: on && "text" in on.content! ? on.content.text : "", left: x - r.left, top: y - r.top });
  };
  const written = (text: string) => {
    const w = writing!, m = w.id && book.get(w.id);
    setWriting(null);
    if (m && m.content && "text" in m.content) commit([edit(m, { ...m.content, text }, session.device)]);
    else add(w.page, { type: w.kind, x: round(w.x), y: round(w.y - hand[w.kind].size * 0.6), size: hand[w.kind].size, color: hand[w.kind].color, text });
  };

  // ---- what is selected ----
  const picked = visible.filter((m) => chosen.has(m.id));
  const change = (f: (c: Content) => Content) => commit(picked.filter(mine).map((m) => edit(m, f(m.content!), session.device)));
  const remove = () => { commit(picked.filter(mine).map((m) => erase(m, session.device))); setChosen(new Set()); };
  const see = (to: Visibility) => {
    const made = picked.filter(mine).flatMap((m) => setVisibility(m, to, session.device));
    commit(made, false);
    setChosen(new Set(made.filter((m) => !m.deleted).map((m) => m.id)));
  };
  const selectionBox = (page: number) => looks.filter((m) => m.page === page && chosen.has(m.id)).map((m) => {
    const b = grow(bounds(m.content!), 0.004);
    return <rect key={m.id} className={`chosen ${mine(m) ? "" : "theirs"}`} x={b.x * 1000} y={b.y * 1000} width={b.w * 1000} height={b.h * 1000} rx="3" />;
  });

  const shown = pages.filter((p): p is number => p !== null).map((p) => p + 1);
  return (
    <div className={`reader ${chrome ? "" : "bare"} ${hand.tool ? "marking" : ""}`}>
      {chrome && (
        <header className="bar">
          <button type="button" aria-label={set ? "Back to the setlist" : "Back to scores"} title={set ? "Back to the setlist" : "Back to scores"} onClick={onClose}><Icon name="back" /></button>
          <h1>{score.title}</h1>
          <span className="where">{shown.join("–")} of {pdf.count}</span>
          {set && <button type="button" className="labelled songs-button" aria-expanded={panel === "songs"} title={set.name} onClick={() => setPanel(panel === "songs" ? null : "songs")}><Icon name="list" />Song {set.at + 1} of {set.songs.length}</button>}
          {toSort > 0 && canShare && <button type="button" className="labelled" onClick={onSort}><Icon name="sort" />Sort {toSort} {toSort === 1 ? "mark" : "marks"}</button>}
          <button type="button" aria-label="Whose marks to show" title="Whose marks to show" aria-expanded={panel === "people"} onClick={() => setPanel(panel === "people" ? null : "people")}><Icon name="people" /></button>
          <button type="button" aria-label="Settings" title="Settings" aria-expanded={panel === "settings"} onClick={() => setPanel(panel === "settings" ? null : "settings")}><Icon name="settings" /></button>
          <button type="button" className="labelled" onClick={perform}><Icon name="perform" />Perform</button>
        </header>
      )}
      <div className="desk">
        {chrome && <ToolStrip hand={hand} choices={choices} setChoices={setChoices} setHand={(h) => { setHand(h); setWriting(null); if (h.tool !== "select") setChosen(new Set()); }}
          undo={book.canUndo ? () => { book.undo(); setChosen(new Set()); again(); } : null} redo={book.canRedo ? () => { book.redo(); again(); } : null}
          fingerDraws={settings.fingerDraws} setFingerDraws={(fingerDraws) => session.set({ fingerDraws })}
          newMarks={settings.newMarks} setNewMarks={(newMarks) => session.set({ newMarks })} canShare={canShare} />}
        <div className="music"><div ref={stage} className="stage" role="region" aria-label="Score" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()}>
          <div className="spread" style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.z})`, gap: GAP }}>
            {ready && pages.map((p, i) => p === null ? (across === 2 && <div key={`empty${i}`} className="empty" style={{ width: viewOf(pages.find((q) => q !== null)!).w * scale } as CSSProperties} />) : (
              <PageView key={p} pdf={pdf} page={p} scale={scale} sharpness={sharpness} view={viewOf(p)} marks={looks.filter((m) => m.page === p)}>
                {selectionBox(p)}
                {box?.page === p && <rect className="lasso" x={box.x * 1000} y={box.y * 1000} width={box.w * 1000} height={box.h * 1000} />}
              </PageView>
            ))}
          </div>
        </div>
          {/* under the music, never over it, and always there in a setlist so the page doesn't change size */}
          {set && <p className="set-strip"><span>{set.note}</span><span>{ending ? (set.next ? `Next: ${set.next}` : "Last song") : ""}</span></p>}
        </div>
        {writing && (
          <div className="float panel" style={{ left: `clamp(8px, ${writing.left - 150}px, calc(100% - 348px))`, top: writing.top > size.h / 2 ? undefined : writing.top + 24, bottom: writing.top > size.h / 2 ? size.h - writing.top + (set ? 56 : 24) : undefined }}>
            {writing.kind === "chord" ? <ChordEditor key={writing.id ?? `${writing.x}`} value={writing.value} onDone={written} onCancel={() => setWriting(null)} />
              : <TextEditor key={writing.id ?? `${writing.x}`} value={writing.value} onDone={written} onCancel={() => setWriting(null)} />}
          </div>
        )}
        {picked.length > 0 && !draft.size && (
          <SelectionBar session={session} marks={picked} canShare={canShare} onSee={see} onRemove={remove} onChange={change} onClose={() => setChosen(new Set())}
            onWrite={() => { const m = picked[0], r = stage.current!.getBoundingClientRect(); if ("text" in m.content!) write({ page: m.page, x: m.content.x, y: m.content.y }, m.content.type, m, r.left + r.width / 2, r.top + 80); setChosen(new Set()); }}
            onHide={() => { session.set({ hiddenMarks: [...settings.hiddenMarks, ...picked.filter((m) => !mine(m)).map((m) => m.id)] }); setChosen(new Set()); }}
            onCopy={() => { commit(picked.filter((m) => !mine(m)).map((m) => newMark({ score: m.score, page: m.page, edition: m.edition, author: session.me, device: session.device, visibility: "private", content: moved(m.content!, 0.01, 0.01) }))); setChosen(new Set()); }}
            onTakeDown={() => { commit(picked.map((m) => erase(m, session.device)), false); setChosen(new Set()); }} />
        )}
        {panel && <aside className="side panel" aria-label={panel === "people" ? "Whose marks to show" : panel === "songs" ? "Songs" : "Settings"}>
          <button type="button" className="shut" aria-label="Close" onClick={() => setPanel(null)}><Icon name="close" /></button>
          {panel === "people" ? <People session={session} marks={book.shown} /> : panel === "settings" ? <SettingsPanel session={session} /> : set && <>
            <h2>{set.name}</h2>
            <ol className="song-list">{set.songs.map((s, i) => <li key={s.id}><button type="button" aria-current={i === set.at || undefined} onClick={() => { setPanel(null); set.goTo(i, "start"); }}><span>{i + 1}</span>{s.title}</button></li>)}</ol>
          </>}
        </aside>}
      </div>
      {told && (told === "performing"
        ? <div className="toast"><span>Performing</span><button type="button" onClick={() => { setTold(null); stopPerforming(); }}>Stop performing</button></div>
        : !performing && <div className="toast" role="status">{told}</div>)}
    </div>
  );
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;
