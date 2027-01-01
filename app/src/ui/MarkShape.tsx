// Draws one mark as SVG, in units of a thousandth of a page width.
import getStroke from "perfect-freehand";
import { memo } from "react";
import type { Content, Point } from "../core/marks";
import { STAMP } from "./stamps";

const K = 1000;

// A pen line as a closed outline, thicker where the pen was pressed harder
export function penPath(points: Point[], size: number, done = true): string {
  const o = getStroke(points.map(([x, y, p]) => [x * K, y * K, p]), { size: size * K, thinning: 0.55, smoothing: 0.5, streamline: 0.35, simulatePressure: false, last: done });
  if (!o.length) return "";
  let d = `M${o[0][0].toFixed(1)} ${o[0][1].toFixed(1)}Q`;
  for (let i = 0; i < o.length; i++) {
    const [x, y] = o[i], [nx, ny] = o[(i + 1) % o.length];
    d += `${x.toFixed(1)} ${y.toFixed(1)} ${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(1)} `;
  }
  return d + "Z";
}

export const linePath = (points: Point[]) =>
  "M" + (points.length === 1 ? [points[0], points[0]] : points).map(([x, y]) => `${(x * K).toFixed(1)} ${(y * K).toFixed(1)}`).join("L");

export const MarkShape = memo(function MarkShape({ content: c }: { content: Content }) {
  switch (c.type) {
    case "stroke":
      return <g fill={c.color}>{c.strokes.map((s, i) => <path key={i} d={penPath(s, c.size)} />)}</g>;
    case "highlight":
      return <path d={c.strokes.map(linePath).join("")} fill="none" stroke={c.color} strokeWidth={c.size * K} strokeLinecap="round" strokeLinejoin="round" />;
    case "text":
    case "chord":
      return (
        <text className={c.type} fontSize={c.size * K} fill={c.color}>
          {c.text.split("\n").map((l, i) => <tspan key={i} x={c.x * K} y={(c.y + c.size * (0.95 + i * 1.25)) * K}>{l || " "}</tspan>)}
        </text>
      );
    case "stamp": {
      const s = STAMP.get(c.stamp), x = c.x * K, y = c.y * K, size = c.size * K;
      if (s?.cover) return <rect x={x - size} y={y - size} width={size * 2} height={size * 2} fill="#fff" />;
      if (s?.glyph) return <text className="glyph" x={x} y={y} dy={`${s.dy}em`} fontSize={size * 2.1} fill={c.color}>{s.glyph}</text>;
      return <text className="word" x={x} y={y} dy=".35em" fontSize={size * 1.35} fill={c.color}>{s?.word ?? c.stamp}</text>;
    }
  }
});
