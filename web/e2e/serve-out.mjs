// Minimal static server for the e2e tests: serves the Next static export
// (`out/`) with clean URLs (/experiment → experiment.html), like nginx in the
// Docker image. No dependency — `npx serve` would download one at test time.
// Localhost only. Usage: node e2e/serve-out.mjs <dir> <port>
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? "out");
const port = Number(process.argv[3] ?? 4319);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".png": "image/png",
};

async function resolveFile(urlPath) {
  for (const candidate of [urlPath, `${urlPath}.html`, path.join(urlPath, "index.html")]) {
    const file = path.join(root, candidate);
    if (file !== root && !file.startsWith(root + path.sep)) return null; // no escaping out/
    try {
      if ((await stat(file)).isFile()) return file;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

http
  .createServer(async (req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    const file = await resolveFile(urlPath);
    if (!file) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    res.end(await readFile(file));
  })
  .listen(port, "127.0.0.1", () => console.log(`serving ${root} on http://127.0.0.1:${port}`));
