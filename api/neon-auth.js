// ============================================================
// Sign-in through this site: relays /neon-auth/<path> (vercel.json) to
// Neon Auth and hands back its answer, cookies included.
//
// Straight from the browser, Neon Auth's session cookie belongs to Neon's
// own site, a third-party cookie that phones' home-screen apps (and some
// browsers) block, so a right password couldn't keep you signed in.
// Relayed here, the cookie is this site's own. A plain Vercel rewrite
// can't do it: Neon Auth refuses requests that arrive with this site's
// hostname ("Invalid hostname header").
//
//     /neon-auth/sign-in/email  →  <NEON_AUTH_URL>/sign-in/email
//
// Needs NEON_AUTH_URL in Vercel (already set for api/claim-account).
// ============================================================

export const config = { maxDuration: 15 };

// Sent on to Neon Auth. The origin goes too: Neon Auth checks it against
// its allowed domains, as it would for a direct request.
const REQUEST_HEADERS = ['content-type', 'cookie', 'authorization', 'accept', 'accept-language', 'user-agent', 'origin', 'referer'];
// Handed back to the browser, besides cookies.
const RESPONSE_HEADERS = ['content-type', 'cache-control', 'location', 'set-auth-jwt', 'set-auth-token'];

async function rawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  const base = (process.env.NEON_AUTH_URL || '').replace(/\/+$/, '');
  if (!base) { res.status(500).json({ error: 'NEON_AUTH_URL is not set.' }); return; }

  const query = { ...(req.query || {}) };
  const sub = [].concat(query.path || []).join('/').replace(/^\/+/, '');
  delete query.path;
  if (!/^[\w\-/.]*$/.test(sub) || sub.split('/').includes('..')) { res.status(400).json({ error: 'Bad path.' }); return; }
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) [].concat(v).forEach(x => search.append(k, x));
  const target = `${base}/${sub}${search.toString() ? `?${search}` : ''}`;

  const headers = {};
  for (const h of REQUEST_HEADERS) if (req.headers[h]) headers[h] = req.headers[h];

  let body;
  if (!['GET', 'HEAD'].includes(req.method)) {
    if (req.body == null) body = await rawBody(req);
    else if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) body = req.body;
    else body = JSON.stringify(req.body);
  }

  const answer = await fetch(target, { method: req.method, headers, body, redirect: 'manual' });

  res.status(answer.status);
  for (const h of RESPONSE_HEADERS) {
    const v = answer.headers.get(h);
    if (v) res.setHeader(h, v);
  }
  // Neon's cookies, made this site's own: no Domain pinning them to Neon.
  const cookies = answer.headers.getSetCookie?.() || [];
  if (cookies.length) res.setHeader('set-cookie', cookies.map(c => c.replace(/;\s*Domain=[^;]*/gi, '')));
  res.send(Buffer.from(await answer.arrayBuffer()));
}
