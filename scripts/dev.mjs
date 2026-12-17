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
const MAX_BODY_BYTES = 12_288;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const enquiriesByAddress = new Map();
const analyticsByDay = new Map();
const analyticsRate = { start: Date.now(), count: 0 };
let inlineStyleHash = '';
const STUDIO_EMAIL = process.env.ENQUIRY_TO_EMAIL || 'hello@thebrandmarinade.com';
const WHATSAPP_RECIPIENT = (process.env.WHATSAPP_NOTIFY_TO || '919820236928').replace(/\D/g, '');
const SERVICE_LABELS = {
  'brand-strategy': 'Positioning',
  'naming-and-verbal-identity': 'Naming and voice',
  'visual-identity': 'Visual identity',
  'guidelines-and-rollout': 'Brand guidelines and rollout',
  'full-identity': 'A complete brand identity',
  'not-sure': 'Not sure yet'
};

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

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function enquirySummary(enquiry) {
  return [
    'New website enquiry',
    `Name: ${enquiry.name}`,
    `Phone: ${enquiry.phone}`,
    `Email: ${enquiry.email}`,
    `Business: ${enquiry.businessName}`,
    enquiry.website ? `Website: ${enquiry.website}` : '',
    `Service: ${SERVICE_LABELS[enquiry.service]}`,
    `About the business: ${enquiry.businessDetails}`,
    `Enquiry: ${enquiry.message}`
  ].filter(Boolean).join('\n');
}

async function sendEnquiryEmail(enquiry) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.ENQUIRY_FROM_EMAIL;
  if (!apiKey || !from) return 'not_configured';
  try {
    const summary = enquirySummary(enquiry);
    const paragraphs = summary.split('\n').map((line) => `<p>${escapeHtml(line)}</p>`).join('');
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [STUDIO_EMAIL],
        reply_to: enquiry.email,
        subject: `New brand enquiry: ${enquiry.businessName}`,
        text: summary,
        html: `<div>${paragraphs}</div>`
      }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) {
      console.error(`Enquiry email delivery failed with status ${response.status}.`);
      return 'failed';
    }
    return 'sent';
  } catch {
    console.error('Enquiry email delivery failed due to a provider connection error.');
    return 'failed';
  }
}

async function sendEnquiryWhatsApp(enquiry) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const templateName = process.env.WHATSAPP_TEMPLATE_NAME;
  if (!token || !phoneNumberId || !templateName) return 'not_configured';
  const version = process.env.WHATSAPP_GRAPH_API_VERSION || 'v27.0';
  if (!/^v\d+\.\d+$/.test(version) || !/^\d+$/.test(phoneNumberId) || !/^\d{7,15}$/.test(WHATSAPP_RECIPIENT)) return 'failed';
  try {
    const summary = enquirySummary(enquiry).slice(0, 950);
    const response = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: WHATSAPP_RECIPIENT,
        type: 'template',
        template: {
          name: templateName,
          language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: summary }] }]
        }
      }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) {
      console.error(`Enquiry WhatsApp delivery failed with status ${response.status}.`);
      return 'failed';
    }
    return 'sent';
  } catch {
    console.error('Enquiry WhatsApp delivery failed due to a provider connection error.');
    return 'failed';
  }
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
    const phone = cleanText(payload.phone, 40);
    const businessName = cleanText(payload.businessName, 160);
    const website = cleanText(payload.website || '', 300);
    const service = cleanText(payload.service, 60);
    const businessDetails = cleanText(payload.businessDetails, 2000);
    const message = cleanText(payload.message, 3000);
    const consent = payload.consent === true;
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    const phoneDigits = phone.replace(/\D/g, '');
    const phoneOk = /^\+?[0-9\s().-]+$/.test(phone) && phoneDigits.length >= 7 && phoneDigits.length <= 15;
    let websiteOk = !website;
    if (website) {
      try {
        const parsed = new URL(website);
        websiteOk = ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
      } catch { websiteOk = false; }
    }
    const allowedFields = new Set(['name', 'phone', 'email', 'businessName', 'website', 'service', 'businessDetails', 'message', 'consent', 'companySite']);
    if (Object.keys(payload).some((key) => !allowedFields.has(key))) return sendJson(res, 400, { error: 'Only the requested enquiry details are accepted.' });
    if (payload.companySite) return sendJson(res, 400, { error: 'The enquiry could not be accepted.' });
    if (name.length > 120 || email.length > 254 || phone.length > 40 || businessName.length > 160 || website.length > 300 || businessDetails.length > 2000 || message.length > 3000) return sendJson(res, 400, { error: 'One or more fields are too long.' });
    if (!name || !emailOk || !phoneOk || !businessName || !websiteOk || !Object.hasOwn(SERVICE_LABELS, service) || !businessDetails || !message || !consent) return sendJson(res, 400, { error: 'Check your contact details, business information, service selection and consent, then try again.' });

    try {
      ensurePrivateDirectory();
      removeExpiredEnquiries();
      const receivedAt = new Date().toISOString();
      const record = { name, phone, email, businessName, website, service, businessDetails, message, consentedAt: receivedAt, receivedAt };
      fs.appendFileSync(ENQUIRIES_FILE, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
      try { fs.chmodSync(ENQUIRIES_FILE, 0o600); } catch { /* Best effort on filesystems without POSIX modes. */ }
      Promise.all([sendEnquiryEmail(record), sendEnquiryWhatsApp(record)]).then(([emailDelivery, whatsappDelivery]) => {
        const whatsappUrl = new URL(`https://wa.me/${WHATSAPP_RECIPIENT}`);
        whatsappUrl.searchParams.set('text', enquirySummary(record));
        sendJson(res, 201, { received: true, delivery: { email: emailDelivery, whatsapp: whatsappDelivery }, whatsappUrl: whatsappUrl.toString() });
      });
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
