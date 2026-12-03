/**
 * Local stand-in for the Vercel functions: `npm run api` in ndtceg/.
 * Mounts the exact same handler at http://localhost:3510/api/ndtceg/*.
 * Vite's dev server proxies /api here.
 */
import http from "node:http";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Load ndtceg/.env (no dependency) BEFORE importing modules that read env.
// Shell vars still win — this only fills what isn't already set.
(function loadEnv() {
  try {
    const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), ".env");
    for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    /* no .env — dev secret warning will fire, which is fine locally */
  }
})();

const { nodeHandler } = await import("./server/handler.js");
const { KV_MODE } = await import("./server/kv.js");

const PORT = process.env.PORT || 3510;

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (!url.pathname.startsWith("/api/ndtceg/")) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    const route = url.pathname.replace(/^\/api\/ndtceg\//, "").replace(/\/$/, "");
    nodeHandler(req, res, route);
  })
  .listen(PORT, () => {
    console.log(`ndtceg api  → http://localhost:${PORT}/api/ndtceg/health`);
    console.log(`storage    → ${KV_MODE}${KV_MODE === "memory" ? " (persisted to ndtceg/.data/dev-kv.json)" : ""}`);
    console.log(`admin      → http://localhost:5190/ndtceg/admin  (password 123 until you change it)`);
  });
