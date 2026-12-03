import http from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL(".", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".csv": "text/csv; charset=utf-8",
  ".wasm": "application/wasm",
};
const bundled = existsSync(resolve(project, "engine/relate_bg.wasm"));
const engineDirectory = bundled ? "engine" : "node_modules/@relate/relate-wasm";
const port = Number(process.env.PORT || (bundled ? 4188 : 4186));
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    const engine = pathname.startsWith("/engine/");
    const root = resolve(project, engine ? engineDirectory : "app");
    const relative = engine
      ? pathname.slice(8)
      : pathname.slice(1) || "index.html";
    const target = resolve(root, relative);
    if (!target.startsWith(root + sep) || !types[extname(target)])
      throw new Error("missing");
    const bytes = await readFile(target);
    res.writeHead(200, {
      "Content-Type": types[extname(target)],
      "X-Content-Type-Options": "nosniff",
    });
    res.end(bytes);
  } catch {
    res.writeHead(404).end("File not found");
  }
});
server.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => {
  const startPage = bundled ? "/?case=rejoin" : "";
  console.log(`Lotline is ready at http://127.0.0.1:${server.address().port}${startPage}`);
});
