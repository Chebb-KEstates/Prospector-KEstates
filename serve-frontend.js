/**
 * Production frontend server: serves build/ and proxies /api/* to the backend,
 * so the app and its API share one origin.
 *
 * Why: when the API lives on another site (e.g. *.cloudwaysapps.com), the
 * session cookie is a third-party cookie. Safari — and therefore every browser
 * on iPhone/iPad, Chrome included — blocks those, so logins never stick.
 * Same origin makes it a first-party cookie that every browser accepts.
 *
 * Only when the site is served THROUGH this server may the frontend be built
 * with an empty API address (call its own origin):
 *   REACT_APP_API_URL= npm run build
 * The live site (owners-crm.kestates.ae) is static files with no /api route —
 * build it with plain `npm run build` (.env.production has the API address).
 *
 * Env: PORT (default 3023), API_TARGET (default http://127.0.0.1:4023).
 * No dependencies — Node's http module only.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3023);
const API = new URL(process.env.API_TARGET || 'http://127.0.0.1:4023');
const ROOT = path.join(__dirname, 'build');
const INDEX = path.join(ROOT, 'index.html');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
};

function proxy(req, res) {
  const fwd = req.headers['x-forwarded-for'];
  const client = req.socket.remoteAddress || '';
  const up = http.request({
    hostname: API.hostname, port: API.port || 80, method: req.method, path: req.url,
    headers: {
      ...req.headers,
      host: `${API.hostname}:${API.port || 80}`,
      'x-forwarded-for': fwd ? `${fwd}, ${client}` : client,
      'x-forwarded-proto': req.headers['x-forwarded-proto'] || 'https',
    },
  }, upRes => {
    res.writeHead(upRes.statusCode || 502, upRes.headers);
    upRes.pipe(res);
  });
  up.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'bad_gateway', message: 'The API is not reachable.' } }));
  });
  req.pipe(up); // streams uploads too — nothing is buffered here
}

function sendFile(res, file, cache) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return sendFile(res, INDEX, false); // SPA fallback
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': st.size,
      // Hashed assets never change; index.html must always be re-checked.
      'cache-control': cache ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

http.createServer((req, res) => {
  if (req.url === '/api' || req.url.startsWith('/api/')) return proxy(req, res);
  let rel;
  try { rel = decodeURIComponent(req.url.split('?')[0]); } catch { rel = '/'; }
  const file = path.join(ROOT, path.normalize(rel));
  if (!file.startsWith(ROOT)) { res.writeHead(400); return res.end(); } // no ../ escapes
  sendFile(res, rel === '/' ? INDEX : file, rel.startsWith('/static/'));
}).listen(PORT, () => console.log(`frontend on :${PORT} → build/, /api → ${API.origin}`));
