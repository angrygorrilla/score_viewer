// The PDFs that are open: the one being played, and the ones either side in a setlist, so the next song is there at once.
import { Pdf } from "./pdf";

export class Shelf {
  private pdfs = new Map<string, Promise<Pdf>>();
  constructor(private file: (score: string) => Promise<ArrayBuffer>) {}

  open(score: string): Promise<Pdf> {
    let p = this.pdfs.get(score);
    if (!p) {
      p = this.file(score).then((data) => Pdf.open(data));
      this.pdfs.set(score, p);
      p.catch(() => { if (this.pdfs.get(score) === p) this.pdfs.delete(score); });
    }
    return p;
  }

  // put away all but these
  keep(scores: string[]) {
    for (const [score, p] of this.pdfs) {
      if (scores.includes(score)) continue;
      this.pdfs.delete(score);
      void p.then((pdf) => pdf.close(), () => {});
    }
  }
}
