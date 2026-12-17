import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { build } from './build.mjs';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 4321);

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

// Watch content/, src/, and public/ for automatic CMS rebuilds
let rebuildTimer = null;
for (const dir of ['content', 'src', 'public']) {
  const full = path.join(ROOT, dir);
  if (fs.existsSync(full)) {
    fs.watch(full, { recursive: true }, () => {
      clearTimeout(rebuildTimer);
      rebuildTimer = setTimeout(() => {
        try {
          build();
        } catch (err) {
          console.error('Rebuild error:', err.message);
        }
      }, 100);
    });
  }
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let filePath = path.join(DIST_DIR, decodeURIComponent(urlPath));

  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  } else if (!fs.existsSync(filePath) && fs.existsSync(`${filePath}/index.html`)) {
    filePath = `${filePath}/index.html`;
  }

  if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Studio preview running at http://127.0.0.1:${PORT}/`);
});
