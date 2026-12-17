import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { build } from './build.mjs';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || '.private-data');
const ENQUIRIES_FILE = path.join(DATA_DIR, 'enquiries.jsonl');
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || '';
const PORT = Number(process.env.PORT || 4321);
const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 8192;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const enquiriesByAddress = new Map();
const analyticsByDay = new Map();
const analyticsRate = { start: Date.now(), count: 0 };
let inlineStyleHash = '';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2'
};

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com 'sha256-${inlineStyleHash}'; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self'; form-action 'self'; upgrade-insecure-requests`);
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function sendText(res, status, text, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(text);
}

function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || !req.headers.host) return false;
  try {
    const expectedOrigin = PUBLIC_ORIGIN || `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`;
    if (new URL(origin).origin !== new URL(expectedOrigin).origin) return false;
  } catch { return false; }
  const fetchSite = req.headers['sec-fetch-site'];
  return !fetchSite || fetchSite === 'same-origin' || fetchSite === 'none';
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let oversized = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        oversized = true;
        return;
      }
      if (!oversized) chunks.push(chunk);
    });
    req.on('end', () => {
      if (oversized) {
        reject(Object.assign(new Error('Request too large'), { status: 413 }));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').trim().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, maxLength + 1);
}

function consumeRateLimit(map, key, limit, windowMs) {
  const now = Date.now();
  const record = map.get(key);
  if (!record || now - record.start >= windowMs) {
    map.set(key, { start: now, count: 1 });
    return true;
  }
  record.count += 1;
  return record.count <= limit;
}

function ensurePrivateDirectory() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(DATA_DIR, 0o700); } catch { /* Best effort on filesystems without POSIX modes. */ }
}

function removeExpiredEnquiries() {
  if (!fs.existsSync(ENQUIRIES_FILE)) return;
  const cutoff = Date.now() - RETENTION_MS;
  const keep = fs.readFileSync(ENQUIRIES_FILE, 'utf8').split('\n').filter(Boolean).filter((line) => {
    try {
      const record = JSON.parse(line);
      return Number.isFinite(Date.parse(record.receivedAt)) && Date.parse(record.receivedAt) >= cutoff;
    } catch { return false; }
  });
  const tempFile = `${ENQUIRIES_FILE}.tmp`;
  fs.writeFileSync(tempFile, keep.length ? `${keep.join('\n')}\n` : '', { mode: 0o600 });
  fs.renameSync(tempFile, ENQUIRIES_FILE);
  try { fs.chmodSync(ENQUIRIES_FILE, 0o600); } catch { /* Best effort on filesystems without POSIX modes. */ }
}

function cleanMap(map, maxAge) {
  const cutoff = Date.now() - maxAge;
  for (const [key, value] of map) if (value.start < cutoff) map.delete(key);
}

function handleEnquiry(req, res) {
  if (!isSameOrigin(req)) return sendJson(res, 403, { error: 'Request origin could not be verified.' });
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return sendJson(res, 415, { error: 'Send the enquiry as JSON.' });
  const address = req.socket.remoteAddress || 'unknown';
  cleanMap(enquiriesByAddress, RATE_LIMIT_WINDOW_MS);
  if (!consumeRateLimit(enquiriesByAddress, address, 5, RATE_LIMIT_WINDOW_MS)) return sendJson(res, 429, { error: 'Too many enquiries. Please try again later.' });

  readJson(req).then((payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return sendJson(res, 400, { error: 'The enquiry format is invalid.' });
    const name = cleanText(payload.name, 120);
    const email = cleanText(payload.email, 254);
    const message = cleanText(payload.message, 3000);
    const consent = payload.consent === true;
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    const allowedFields = new Set(['name', 'email', 'message', 'consent']);
    if (Object.keys(payload).some((key) => !allowedFields.has(key))) return sendJson(res, 400, { error: 'Only the requested enquiry details are accepted.' });
    if (name.length > 120 || email.length > 254 || message.length > 3000) return sendJson(res, 400, { error: 'One or more fields are too long.' });
    if (!name || !emailOk || !message || !consent) return sendJson(res, 400, { error: 'Check your name, email, message and consent, then try again.' });

    try {
      ensurePrivateDirectory();
      removeExpiredEnquiries();
      const record = { name, email, message, consentedAt: new Date().toISOString(), receivedAt: new Date().toISOString() };
      fs.appendFileSync(ENQUIRIES_FILE, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
      try { fs.chmodSync(ENQUIRIES_FILE, 0o600); } catch { /* Best effort on filesystems without POSIX modes. */ }
      return sendJson(res, 201, { received: true });
    } catch (error) {
      console.error('Enquiry could not be stored:', error.message);
      return sendJson(res, 500, { error: 'The enquiry could not be saved. Please email the studio.' });
    }
  }).catch((error) => {
    if (!res.headersSent && !res.destroyed) sendJson(res, error.status || 400, { error: error.status === 413 ? 'The enquiry is too large.' : 'The request could not be read.' });
  });
}

function handleAnalytics(req, res) {
  if (!isSameOrigin(req)) return sendJson(res, 403, { error: 'Request origin could not be verified.' });
  if (req.headers['x-analytics-consent'] !== 'granted') return sendJson(res, 403, { error: 'Analytics consent is required.' });
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return sendJson(res, 415, { error: 'Send the page category as JSON.' });
  if (Date.now() - analyticsRate.start >= 60_000) { analyticsRate.start = Date.now(); analyticsRate.count = 0; }
  analyticsRate.count += 1;
  if (analyticsRate.count > 120) return sendJson(res, 429, { error: 'Too many analytics requests.' });
  readJson(req).then((payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return sendJson(res, 400, { error: 'The analytics format is invalid.' });
    const categories = new Set(['home', 'projects', 'all-projects', 'project']);
    if (!categories.has(payload.page)) return sendJson(res, 400, { error: 'Unknown page category.' });
    const day = new Date().toISOString().slice(0, 10);
    const cutoff = Date.now() - 35 * 24 * 60 * 60 * 1000;
    for (const key of analyticsByDay.keys()) {
      if (Date.parse(`${key.slice(0, 10)}T00:00:00Z`) < cutoff) analyticsByDay.delete(key);
    }
    const key = `${day}:${payload.page}`;
    analyticsByDay.set(key, (analyticsByDay.get(key) || 0) + 1);
    return res.writeHead(204).end();
  }).catch((error) => {
    if (!res.headersSent && !res.destroyed) sendJson(res, error.status || 400, { error: 'The analytics request could not be read.' });
  });
}

function tokenMatches(req) {
  const expected = process.env.ANALYTICS_ADMIN_TOKEN || '';
  const supplied = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

function analyticsSummary(req, res) {
  if (!tokenMatches(req)) return sendJson(res, 404, { error: 'Not found.' });
  const totals = {};
  for (const [key, count] of analyticsByDay) {
    const [day, page] = key.split(':');
    totals[day] ||= {};
    totals[day][page] = count;
  }
  return sendJson(res, 200, totals);
}

function serveStatic(req, res, pathname) {
  let filePath = path.resolve(DIST_DIR, `.${pathname}`);
  const relativePath = path.relative(DIST_DIR, filePath);
  if (relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) return sendText(res, 403, 'Forbidden');
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
  else if (!fs.existsSync(filePath) && fs.existsSync(`${filePath}/index.html`)) filePath = `${filePath}/index.html`;
  const resolved = path.resolve(filePath);
  const finalRelativePath = path.relative(DIST_DIR, resolved);
  if (finalRelativePath === '..' || finalRelativePath.startsWith(`..${path.sep}`) || path.isAbsolute(finalRelativePath)) return sendText(res, 403, 'Forbidden');
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return sendText(res, 404, 'Not found');
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(resolved).pipe(res);
}

function buildSite() {
  build();
  const html = fs.readFileSync(path.join(DIST_DIR, 'index.html'), 'utf8');
  const inlineStyle = html.match(/<style>([\s\S]*?)<\/style>/)?.[1];
  if (!inlineStyle) throw new Error('Generated homepage is missing its inline stylesheet.');
  inlineStyleHash = createHash('sha256').update(inlineStyle).digest('base64');
}

ensurePrivateDirectory();
removeExpiredEnquiries();
if (PUBLIC_ORIGIN) {
  const parsedOrigin = new URL(PUBLIC_ORIGIN);
  if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.origin !== PUBLIC_ORIGIN) throw new Error('PUBLIC_ORIGIN must be a bare HTTP(S) origin.');
}
buildSite();

// Watch source folders and rebuild the static frontend during local development.
let rebuildTimer = null;
for (const dir of ['content', 'src', 'public']) {
  const full = path.join(ROOT, dir);
  if (fs.existsSync(full)) {
    fs.watch(full, { recursive: true }, () => {
      clearTimeout(rebuildTimer);
      rebuildTimer = setTimeout(() => {
        try { buildSite(); } catch (error) { console.error('Rebuild error:', error.message); }
      }, 150);
    });
  }
}

const server = http.createServer((req, res) => {
  securityHeaders(res);
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
  } catch {
    return sendText(res, 400, 'Invalid request path');
  }
  if (pathname.includes('\\') || pathname.includes('\0')) return sendText(res, 400, 'Invalid request path');

  if (pathname === '/api/enquiries') {
    if (req.method !== 'POST') return sendText(res, 405, 'Method not allowed', { Allow: 'POST' });
    return handleEnquiry(req, res);
  }
  if (pathname === '/api/analytics/pageview') {
    if (req.method !== 'POST') return sendText(res, 405, 'Method not allowed', { Allow: 'POST' });
    return handleAnalytics(req, res);
  }
  if (pathname === '/api/analytics/summary') {
    if (req.method !== 'GET') return sendText(res, 405, 'Method not allowed', { Allow: 'GET' });
    return analyticsSummary(req, res);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  return serveStatic(req, res, pathname);
});

server.headersTimeout = 10_000;
server.requestTimeout = 15_000;
server.listen(PORT, HOST, () => console.log(`Studio preview and enquiry backend running at http://${HOST}:${PORT}/`));
