// ============================================================
// Runs the Vercel functions in api/ locally, for trying the app on Neon
// (npm start doesn't serve /api). Reads .env and .env.neon; prints no
// secrets. The app finds it through REACT_APP_API_BASE (see
// .claude/launch.json, "taskflow-neon").
//
//     node scripts/dev-api.mjs        → http://localhost:3002/api/<name>
// ============================================================
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const f of ['.env', '.env.neon']) {
  const file = path.join(root, f);
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim();
  }
}
const PORT = Number(process.env.API_PORT) || 3002;

http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const name = (/^\/api\/([\w-]+)$/.exec(url.pathname) || [])[1];
  const file = name && path.join(root, 'api', `${name}.js`);
  if (!file || !fs.existsSync(file)) { res.statusCode = 404; res.end('{"error":"not found"}'); return; }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  let body = raw;
  try { body = raw ? JSON.parse(raw) : {}; } catch { /* leave as text */ }
  // The bits of Vercel's request and response the functions use.
  const vreq = Object.assign(req, { body, query: Object.fromEntries(url.searchParams) });
  const vres = Object.assign(res, {
    status(c) { res.statusCode = c; return vres; },
    json(x) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(x)); return vres; },
    send(x) { res.end(x); return vres; },
  });
  try {
    const { default: handler } = await import(pathToFileURL(file).href);
    await handler(vreq, vres);
  } catch (e) {
    console.error(`${name}:`, e.message);
    if (!res.writableEnded) { res.statusCode = 500; res.end(JSON.stringify({ error: e.message })); }
  }
  console.log(`${req.method} /api/${name} → ${res.statusCode}`);
}).listen(PORT, () => console.log(`API functions on http://localhost:${PORT}/api/…`));
