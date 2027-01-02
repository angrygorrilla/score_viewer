import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const PDFJS = "node_modules/pdfjs-dist";
const PDFJS_FOLDERS = ["cmaps", "standard_fonts", "wasm", "iccs"];

// pdf.js fetches these when a PDF needs them: fonts that aren't in the file, and decoders for scanned pages
function pdfjsFiles(): Plugin {
  return {
    name: "pdfjs-files",
    generateBundle() {
      for (const folder of PDFJS_FOLDERS) for (const f of readdirSync(join(PDFJS, folder)))
        this.emitFile({ type: "asset", fileName: `pdfjs/${folder}/${f}`, source: readFileSync(join(PDFJS, folder, f)) });
    },
    configureServer(server) {
      server.middlewares.use("/pdfjs", (req, res, next) => {
        const [folder, file] = (req.url ?? "").split("?")[0].slice(1).split("/").map(decodeURIComponent);
        if (!PDFJS_FOLDERS.includes(folder) || !readdirSync(join(PDFJS, folder)).includes(file)) return next();
        if (file.endsWith(".wasm")) res.setHeader("Content-Type", "application/wasm");
        res.end(readFileSync(join(PDFJS, folder, file)));
      });
    },
  };
}

// Fills in service-worker.js with the files to keep for offline use, and a version that changes when they do
function offline(): Plugin {
  return {
    name: "offline",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const files = Object.keys(bundle).filter((f) => !f.startsWith("pdfjs/cmaps") && !f.endsWith(".map")).sort();
        const hash = createHash("sha256");
        for (const f of files) { const b = bundle[f]; hash.update(f).update(b.type === "chunk" ? b.code : b.source); }
        this.emitFile({
          type: "asset", fileName: "service-worker.js",
          source: readFileSync("src/service-worker.js", "utf8")
            .replace("__VERSION__", hash.digest("hex").slice(0, 12)).replace("__FILES__", JSON.stringify([".", "icon.svg", "icon-192.png", "icon-512.png", "manifest.webmanifest", ...files.filter((f) => f !== "index.html")])),
        });
      },
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), pdfjsFiles(), offline()],
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
  server: { proxy: { "/api": "http://127.0.0.1:5050" } },
  test: { environment: "node" },
});
