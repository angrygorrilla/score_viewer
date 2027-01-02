// Opening PDFs and turning their pages into pictures.
import { getDocument, GlobalWorkerOptions, PDFWorker, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { Box } from "../core/marks";

GlobalWorkerOptions.workerSrc = workerUrl;
// What pdf.js needs besides its own code: character maps, standard fonts, and the decoders for scanned pages, without
// which those come out blank. vite.config.ts puts them there
const FILES = new URL(`${import.meta.env.BASE_URL}pdfjs/`, location.href).href;
const FOLDERS: Record<string, string> = { cMapUrl: "cmaps/", standardFontDataUrl: "standard_fonts/", wasmUrl: "wasm/" };

// Each is fetched once and then held, so that it is still there when the group's server isn't
const held = new Map<string, Promise<Uint8Array>>();
function need(path: string): Promise<Uint8Array> {
  let file = held.get(path);
  if (!file) {
    file = fetch(FILES + path).then(async (r) => {
      if (!r.ok) throw new Error(`${path} could not be fetched: ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    });
    held.set(path, file);
    file.catch(() => held.delete(path));
  }
  return file;
}
// the shape pdf.js asks for
class Files {
  async fetch({ kind, filename }: { kind: string; filename: string }) { return (await need(FOLDERS[kind] + filename)).slice(); }
}

// Made ready when the app starts, not when the first score is opened: by then the server may be off, and over home Wi-Fi
// the browser keeps no copy of the app to fall back on (README.md, "What works over home Wi-Fi")
const engine = new PDFWorker();
for (const decoder of ["openjpeg.wasm", "jbig2.wasm"]) void need(`wasm/${decoder}`).catch(() => {});

const MAX_PIXELS = 16e6; // Safari refuses much larger canvases
const KEEP = 8; // pages

export interface Page { ratio: number } // height over width

export class Pdf {
  private pictures = new Map<string, Promise<HTMLCanvasElement>>();
  private inkBoxes = new Map<number, Promise<Box>>();
  private constructor(private doc: PDFDocumentProxy, public pages: Page[]) {}

  static async open(data: ArrayBuffer): Promise<Pdf> {
    const doc = await getDocument({
      data: data.slice(0), // pdf.js takes the buffer over
      worker: engine,
      BinaryDataFactory: Files, useWorkerFetch: false,
      // pdf.js wants to see addresses for these, and then asks Files for what is in them
      cMapUrl: `${FILES}cmaps/`, standardFontDataUrl: `${FILES}standard_fonts/`, wasmUrl: `${FILES}wasm/`, iccUrl: `${FILES}iccs/`,
    }).promise;
    const pages = await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => {
      const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
      return { ratio: v.height / v.width };
    }));
    return new Pdf(doc, pages);
  }

  get count() { return this.pages.length; }
  close() { this.pictures.clear(); void this.doc.loadingTask.destroy(); }

  // The page as a canvas about `width` pixels wide. Kept for a while, so the next page is ready before it's needed
  picture(page: number, width: number): Promise<HTMLCanvasElement> {
    const w = Math.ceil(Math.min(width, Math.sqrt(MAX_PIXELS / this.pages[page].ratio)) / 64) * 64;
    const key = `${page}@${w}`;
    const had = this.pictures.get(key);
    const made = had ?? this.draw(page, w);
    this.pictures.delete(key);
    this.pictures.set(key, made);
    made.catch(() => this.pictures.delete(key));
    for (const old of this.pictures.keys()) {
      if (this.pictures.size <= KEEP) break;
      this.pictures.delete(old);
    }
    return made;
  }

  private async draw(page: number, width: number): Promise<HTMLCanvasElement> {
    const p = await this.doc.getPage(page + 1);
    const viewport = p.getViewport({ scale: width / p.getViewport({ scale: 1 }).width });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.round(viewport.height);
    await p.render({ canvas, viewport }).promise;
    return canvas;
  }

  // Where the printing is on a page, for trimming its margins
  inkBox(page: number): Promise<Box> {
    let box = this.inkBoxes.get(page);
    if (!box) this.inkBoxes.set(page, (box = this.draw(page, 320).then((c) => findInk(c))));
    return box;
  }
}

const MARGIN = 0.015;
function findInk(c: HTMLCanvasElement): Box {
  const { width: w, height: h } = c;
  const whole = { x: 0, y: 0, w: 1, h: h / w };
  const px = c.getContext("2d")!.getImageData(0, 0, w, h).data;
  const columns = new Uint32Array(w), rows = new Uint32Array(h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4)
    if (px[i] + px[i + 1] + px[i + 2] < 480) { columns[x]++; rows[y]++; }
  // a lone dark pixel is a speck on a scan; an edge that is dark all along is the scanner's shadow
  const ends = (counts: Uint32Array, across: number) => {
    const inked = (n: number) => n > 1 && n < across * 0.9;
    const a = counts.findIndex(inked), b = counts.findLastIndex(inked);
    return a < 0 ? null : [a, b + 1];
  };
  const xs = ends(columns, h), ys = ends(rows, w);
  if (!xs || !ys) return whole;
  const l = Math.max(0, xs[0] / w - MARGIN), t = Math.max(0, ys[0] / w - MARGIN);
  const r = Math.min(1, xs[1] / w + MARGIN), b = Math.min(h / w, ys[1] / w + MARGIN);
  return r - l < 0.3 || b - t < 0.2 ? whole : { x: l, y: t, w: r - l, h: b - t };
}
