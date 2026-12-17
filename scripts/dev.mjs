import fs from 'node:fs';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { getCountries, parsePhoneNumberFromString } from 'libphonenumber-js';
import { build } from './build.mjs';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/brand-marinade-private-data' : '.private-data'));
const ENQUIRIES_FILE = path.join(DATA_DIR, 'enquiries.jsonl');
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || '';
const PORT = Number(process.env.PORT || 4321);
const TRUST_PROXY_HOPS = Number(process.env.TRUST_PROXY_HOPS ?? (process.env.VERCEL ? '1' : '0'));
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
  const upgradeInsecure = PUBLIC_ORIGIN.startsWith('https:') ? '; upgrade-insecure-requests' : '';
  res.setHeader('Content-Security-Policy', `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com 'sha256-${inlineStyleHash}'; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self'; form-action 'self'${upgradeInsecure}`);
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
    const expectedOrigin = PUBLIC_ORIGIN || `${req.secure ? 'https' : 'http'}://${req.headers.host}`;
    if (new URL(origin).origin !== new URL(expectedOrigin).origin) return false;
  } catch { return false; }
  const fetchSite = req.headers['sec-fetch-site'];
  return !fetchSite || fetchSite === 'same-origin' || fetchSite === 'none';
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

async function handleEnquiry(req, res) {
  if (!isSameOrigin(req)) return sendJson(res, 403, { error: 'Request origin could not be verified.' });
  if (!req.is('application/json')) return sendJson(res, 415, { error: 'Send the enquiry as JSON.' });
  const payload = req.body;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return sendJson(res, 400, { error: 'The enquiry format is invalid.' });
  const address = req.socket.remoteAddress || 'unknown';
  cleanMap(enquiriesByAddress, RATE_LIMIT_WINDOW_MS);
  if (!consumeRateLimit(enquiriesByAddress, address, 5, RATE_LIMIT_WINDOW_MS)) return sendJson(res, 429, { error: 'Too many enquiries. Please try again later.' });
  const name = cleanText(payload.name, 120);
  const email = cleanText(payload.email, 254);
  const rawPhone = cleanText(payload.phone, 60);
  const phoneCountry = cleanText(payload.phoneCountry, 2).toUpperCase();
  const businessName = cleanText(payload.businessName, 160);
  const website = cleanText(payload.website || '', 300);
  const service = cleanText(payload.service, 60);
  const businessDetails = cleanText(payload.businessDetails, 2000);
  const message = cleanText(payload.message, 3000);
  const consent = payload.consent === true;
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const phoneSyntaxOk = /^\+?[0-9\s().-]+$/.test(rawPhone);
  const allowedFields = new Set(['name', 'phone', 'phoneCountry', 'email', 'businessName', 'website', 'service', 'businessDetails', 'message', 'consent', 'companySite']);
  if (Object.keys(payload).some((key) => !allowedFields.has(key))) return sendJson(res, 400, { error: 'Only the requested enquiry details are accepted.' });
  if (payload.companySite) return sendJson(res, 400, { error: 'The enquiry could not be accepted.' });
  if (!getCountries().includes(phoneCountry)) return sendJson(res, 400, { error: 'Choose a country or region calling code.', field: 'phoneCountry' });
  const phoneNumber = phoneSyntaxOk ? parsePhoneNumberFromString(rawPhone, phoneCountry) : undefined;
  const phoneOk = phoneNumber?.isValid() === true;
  let websiteOk = !website;
  if (website) {
    try {
      const parsed = new URL(website);
      websiteOk = ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
    } catch { websiteOk = false; }
  }
  if (name.length > 120 || email.length > 254 || rawPhone.length > 60 || businessName.length > 160 || website.length > 300 || businessDetails.length > 2000 || message.length > 3000) return sendJson(res, 400, { error: 'One or more fields are too long.' });
  if (!name) return sendJson(res, 400, { error: 'Enter your name.', field: 'name' });
  if (!emailOk) return sendJson(res, 400, { error: 'Enter a valid email address.', field: 'email' });
  if (!phoneOk) return sendJson(res, 400, { error: 'Enter a valid phone number for the selected country or region.', field: 'phone' });
  if (!businessName) return sendJson(res, 400, { error: 'Enter your business name.', field: 'businessName' });
  if (!websiteOk) return sendJson(res, 400, { error: 'Enter a valid website address or leave the field blank.', field: 'website' });
  if (!Object.hasOwn(SERVICE_LABELS, service)) return sendJson(res, 400, { error: 'Choose the service you are interested in.', field: 'service' });
  if (!businessDetails) return sendJson(res, 400, { error: 'Tell us briefly about the business.', field: 'businessDetails' });
  if (!message) return sendJson(res, 400, { error: 'Tell us what you would like help with.', field: 'message' });
  if (!consent) return sendJson(res, 400, { error: 'Please agree before submitting your enquiry.', field: 'consent' });

  try {
    ensurePrivateDirectory();
    removeExpiredEnquiries();
    const receivedAt = new Date().toISOString();
    const record = { name, phone: phoneNumber.number, phoneCountry, email, businessName, website, service, businessDetails, message, consentedAt: receivedAt, receivedAt };
    fs.appendFileSync(ENQUIRIES_FILE, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(ENQUIRIES_FILE, 0o600); } catch { /* Best effort on filesystems without POSIX modes. */ }
    const [emailDelivery, whatsappDelivery] = await Promise.all([sendEnquiryEmail(record), sendEnquiryWhatsApp(record)]);
    const whatsappUrl = new URL(`https://wa.me/${WHATSAPP_RECIPIENT}`);
    whatsappUrl.searchParams.set('text', enquirySummary(record));
    return sendJson(res, 201, { received: true, delivery: { email: emailDelivery, whatsapp: whatsappDelivery }, whatsappUrl: whatsappUrl.toString() });
  } catch (error) {
    console.error('Enquiry could not be stored:', error.message);
    return sendJson(res, 500, { error: 'The enquiry could not be saved. Please email the studio.' });
  }
}

function requireSameOrigin(req, res, next) {
  if (!isSameOrigin(req)) return sendJson(res, 403, { error: 'Request origin could not be verified.' });
  next();
}

function requireJson(req, res, next) {
  if (!req.is('application/json')) return sendJson(res, 415, { error: 'Send a JSON request.' });
  next();
}

function enquiryRateLimit(req, res, next) {
  const address = req.ip || req.socket.remoteAddress || 'unknown';
  cleanMap(enquiriesByAddress, RATE_LIMIT_WINDOW_MS);
  if (!consumeRateLimit(enquiriesByAddress, address, 5, RATE_LIMIT_WINDOW_MS)) return sendJson(res, 429, { error: 'Too many enquiries. Please try again later.' });
  next();
}

function handleAnalytics(req, res) {
  if (!isSameOrigin(req)) return sendJson(res, 403, { error: 'Request origin could not be verified.' });
  if (req.headers['x-analytics-consent'] !== 'granted') return sendJson(res, 403, { error: 'Analytics consent is required.' });
  if (!req.is('application/json')) return sendJson(res, 415, { error: 'Send the page category as JSON.' });
  if (Date.now() - analyticsRate.start >= 60_000) { analyticsRate.start = Date.now(); analyticsRate.count = 0; }
  analyticsRate.count += 1;
  if (analyticsRate.count > 120) return sendJson(res, 429, { error: 'Too many analytics requests.' });
  const payload = req.body;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some((key) => key !== 'page')) return sendJson(res, 400, { error: 'The analytics format is invalid.' });
  const categories = new Set(['home', 'projects', 'all-projects', 'project']);
  if (!categories.has(payload.page)) return sendJson(res, 400, { error: 'Unknown page category.' });
  const day = new Date().toISOString().slice(0, 10);
  const cutoff = Date.now() - 35 * 24 * 60 * 60 * 1000;
  for (const key of analyticsByDay.keys()) {
    if (Date.parse(`${key.slice(0, 10)}T00:00:00Z`) < cutoff) analyticsByDay.delete(key);
  }
  const key = `${day}:${payload.page}`;
  analyticsByDay.set(key, (analyticsByDay.get(key) || 0) + 1);
  return res.sendStatus(204);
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

function setInlineStyleHash() {
  const html = fs.readFileSync(path.join(DIST_DIR, 'index.html'), 'utf8');
  const inlineStyle = html.match(/<style>([\s\S]*?)<\/style>/)?.[1];
  if (!inlineStyle) throw new Error('Generated homepage is missing its inline stylesheet.');
  inlineStyleHash = createHash('sha256').update(inlineStyle).digest('base64');
}

function buildSite() {
  build();
  setInlineStyleHash();
}

if (!process.env.VERCEL) {
  ensurePrivateDirectory();
  removeExpiredEnquiries();
}
if (PUBLIC_ORIGIN) {
  const parsedOrigin = new URL(PUBLIC_ORIGIN);
  if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.origin !== PUBLIC_ORIGIN) throw new Error('PUBLIC_ORIGIN must be a bare HTTP(S) origin.');
}
if (!Number.isInteger(TRUST_PROXY_HOPS) || TRUST_PROXY_HOPS < 0 || TRUST_PROXY_HOPS > 5) throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 5.');
if (!process.env.VERCEL) buildSite();
else setInlineStyleHash();

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', TRUST_PROXY_HOPS);
app.use((req, res, next) => {
  securityHeaders(res);
  res.setHeader('Cache-Control', 'no-cache');
  next();
});

app.post('/api/enquiries', requireSameOrigin, requireJson, enquiryRateLimit, express.json({ limit: MAX_BODY_BYTES, strict: true }), handleEnquiry);
app.post('/api/analytics/pageview', requireSameOrigin, requireJson, express.json({ limit: '2kb', strict: true }), handleAnalytics);
app.get('/api/analytics/summary', analyticsSummary);
app.use(express.static(DIST_DIR, { index: 'index.html', dotfiles: 'deny', fallthrough: false, redirect: true, maxAge: 0 }));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number(error.status || error.statusCode) || 500;
  if (req.path.startsWith('/api/')) {
    const message = status === 413 ? 'The request is too large.' : status === 400 ? 'The request format is invalid.' : 'The request could not be completed.';
    return sendJson(res, status, { error: message });
  }
  return sendText(res, status === 404 ? 404 : 400, status === 404 ? 'Not found' : 'Invalid request');
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = app.listen(PORT, HOST, () => console.log(`Express studio server running at http://${HOST}:${PORT}/`));
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
}

export default app;
