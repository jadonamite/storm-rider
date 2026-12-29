// Local server: the API plus the static page in site/.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { handle } from "./src/http.js";

const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".yaml": "text/yaml", ".txt": "text/plain", ".xml": "application/xml", ".woff2": "font/woff2" };
const port = Number(process.env.PORT || 8787);

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const r = await handle(new Request(url, { method: req.method, headers: req.headers }));
  if (r) {
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  const file = path.join("site", url.pathname === "/" ? "index.html" : url.pathname);
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, () => console.log(`storm-rider on http://localhost:${port}`));
