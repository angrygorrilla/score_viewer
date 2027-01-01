// One page: its picture, with marks over it. Everything inside is placed in page widths, so it scales together.
import { useEffect, useRef, type ReactNode } from "react";
import type { Box, LocalMark } from "../core/marks";
import type { Pdf } from "../data/pdf";
import { MarkShape } from "./MarkShape";

interface Props {
  pdf: Pdf;
  page: number;
  scale: number; // screen pixels per page width
  sharpness?: number; // how much finer to draw the picture, while zoomed in
  view: Box; // the part of the page to show
  marks: LocalMark[];
  markClass?: (m: LocalMark) => string;
  children?: ReactNode; // more SVG on top
}

export function PageView({ pdf, page, scale, sharpness = 1, view, marks, markClass, children }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const ratio = pdf.pages[page].ratio;
  const pixels = scale * sharpness * Math.min(devicePixelRatio || 1, 3);

  useEffect(() => {
    let wanted = true;
    void pdf.picture(page, pixels).then((canvas) => {
      if (!wanted || !holder.current) return;
      // the same picture can be on screen twice (the review screen), and a canvas can only be in one place
      const shown = canvas.isConnected && canvas.parentElement !== holder.current ? copyOf(canvas) : canvas;
      holder.current.replaceChildren(shown);
    }, (e) => { if (wanted) console.error(`Page ${page + 1} could not be drawn`, e); });
    return () => { wanted = false; };
  }, [pdf, page, pixels]);

  const svg = { viewBox: `0 0 1000 ${1000 * ratio}`, "aria-hidden": true } as const;
  const shape = (m: LocalMark) => <g key={m.id} className={`mark ${m.visibility} ${markClass?.(m) ?? ""}`}><MarkShape content={m.content!} /></g>;
  return (
    <div className="page" style={{ width: view.w * scale, height: view.h * scale }}>
      <div className="sheet" data-page={page} style={{ width: scale, height: scale * ratio, left: -view.x * scale, top: -view.y * scale }}>
        <div ref={holder} className="picture" />
        <svg {...svg} className="highlights">{marks.filter((m) => m.content!.type === "highlight").map(shape)}</svg>
        <svg {...svg} className="ink">{marks.filter((m) => m.content!.type !== "highlight").map(shape)}{children}</svg>
      </div>
    </div>
  );
}

function copyOf(c: HTMLCanvasElement) {
  const made = document.createElement("canvas");
  made.width = c.width; made.height = c.height;
  made.getContext("2d")!.drawImage(c, 0, 0);
  return made;
}
