import type { ReactNode } from "react";

const PATHS: Record<string, ReactNode> = {
  pen: <path d="m4 20 1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1ZM14 7l3 3" />,
  highlighter: <><path d="m9 11 7-7 4 4-7 7-4.5.5L9 11ZM8.5 15.5 6 18H3l3.5-3.5" /><path d="M11 20h10" /></>,
  eraser: <path d="m8 20-5-5a1.5 1.5 0 0 1 0-2l9.5-9a1.5 1.5 0 0 1 2 0l5.5 5.5a1.5 1.5 0 0 1 0 2L12 20H8Zm0 0h13M8 8.5l7.5 7.5" />,
  text: <path d="M5 7V5h14v2M12 5v14M9 19h6" />,
  select: <path d="M5 3.5 19 11l-6 1.8L10 19 5 3.5Z" />,
  undo: <path d="M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-4" />,
  redo: <path d="m16 5 4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h4" />,
  back: <path d="m14.5 5-7 7 7 7" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  people: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-4 2.5-6 6.5-6s6.5 2 6.5 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.5c2.3.7 3.5 2.5 3.5 5.5" /></>,
  settings: <><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.5" /><circle cx="8" cy="17" r="2.5" /></>,
  perform: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  finger: <path d="M9 13V5a1.7 1.7 0 0 1 3.4 0v6l5 1.2c1.4.3 2.1 1.3 1.9 2.7L18.5 21H10l-4.5-6a1.6 1.6 0 0 1 2.4-2L9 14" />,
  sort: <path d="M4 6h9M4 12h6M4 18h6M14 15l3 3 4.5-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  trash: <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />,
  hide: <><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6ZM4 20 20 4" /></>,
  copy: <><path d="M8 8h11v12H8z" /><path d="M5 16V4h11" /></>,
  file: <path d="M6 3h8l4 4v14H6V3Zm8 0v4h4" />,
  download: <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />,
  play: <path d="M7 4.5v15l12-7.5-12-7.5Z" />,
  drag: <path d="M5 9h14M5 15h14" />,
  list: <path d="M9 6h11M9 12h11M9 18h11M4 6h.5M4 12h.5M4 18h.5" />,
  chordfile: <path d="M4 20h16M4 16h16M7 4v8M7 12a2 2 0 1 1-2-2M17 3v8M17 11a2 2 0 1 1-2-2M7 4l10-1" />,
};

export const Icon = ({ name }: { name: string }) => (
  <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[name]}</svg>
);
