import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCountries, getCountryCallingCode } from 'libphonenumber-js';

const ROOT = process.cwd();
const CONTENT_DIR = path.join(ROOT, 'content');
const PUBLIC_DIR = path.join(ROOT, 'public');
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist');

// ---------------------------------------------------------------------------
// Helpers: Escape, Slugify, Frontmatter & Markdown Parser (Zero Dependencies)
// ---------------------------------------------------------------------------

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(value, { allowMailto = false } = {}) {
  const url = String(value || '').trim();
  if (!url || /[\u0000-\u001f\u007f\\]/.test(url)) return '';
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  if (url.startsWith('#')) return url;
  if (/^https:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:') return url;
    } catch { return ''; }
  }
  if (allowMailto && /^mailto:[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(url)) return url;
  return '';
}

function safeEmail(value) {
  const email = String(value || '').trim();
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(email)
    ? email
    : '';
}

function safeExternalUrl(value) {
  const url = safeUrl(value);
  return /^https:\/\//i.test(url) ? url : '';
}

function internalHref(value, assetPrefix = '') {
  const url = safeUrl(value, { allowMailto: true });
  if (!url.startsWith('/') || url.startsWith('//')) return url || '#';
  const parsed = new URL(url, 'https://brand-marinade.invalid');
  const segments = parsed.pathname.split('/').filter(Boolean);
  const pathPart = parsed.pathname.endsWith('.html')
    ? segments.join('/')
    : `${segments.length ? `${segments.join('/')}/` : ''}index.html`;
  return `${assetPrefix}${pathPart}${parsed.search}${parsed.hash}`;
}

function phoneCountryOptions() {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  return getCountries()
    .map((country) => ({ country, name: names.of(country) || country, callingCode: getCountryCallingCode(country) }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ country, name, callingCode }) => `<option value="${country}">${escapeHtml(name)} (+${callingCode})</option>`)
    .join('\n');
}

function previewAssetUrl(value, assetPrefix = '') {
  const url = safeUrl(value);
  return url.startsWith('/') && assetPrefix ? `${assetPrefix}${url.slice(1)}` : url;
}

function inlineLocalImage(value) {
  const url = safeUrl(value);
  if (!url.startsWith('/') || url.startsWith('//')) return '';
  const imagePath = path.resolve(PUBLIC_DIR, `.${url}`);
  const relative = path.relative(PUBLIC_DIR, imagePath);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !fs.existsSync(imagePath)) return '';
  const mime = ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' })[path.extname(imagePath).toLowerCase()];
  if (!mime || !fs.statSync(imagePath).isFile()) return '';
  return `data:${mime};base64,${fs.readFileSync(imagePath).toString('base64')}`;
}

function standaloneStyles() {
  const tokens = fs.readFileSync(path.join(SRC_DIR, 'styles', 'tokens.css'), 'utf8');
  const base = fs.readFileSync(path.join(SRC_DIR, 'styles', 'base.css'), 'utf8');
  const main = fs.readFileSync(path.join(SRC_DIR, 'styles', 'main.css'), 'utf8')
    .replace(/^@import\s+url\(['"]\.\/tokens\.css['"]\);\s*/m, '')
    .replace(/^@import\s+url\(['"]\.\/base\.css['"]\);\s*/m, '');
  return `${tokens}\n${base}\n${main}`;
}

function slugify(str) {
  return String(str)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function formatMonthYear(iso) {
  if (!iso) return '';
  const match = /^(\d{4})-(\d{2})$/.exec(String(iso).trim());
  if (!match) return String(iso);
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const mIdx = Number(match[2]) - 1;
  return `${months[mIdx] || match[2]} ${match[1]}`;
}

function parseFrontmatter(raw) {
  const normalized = raw.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { data: {}, body: normalized };
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return { data: {}, body: normalized };
  }
  const fmBlock = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5).trim();

  const data = {};
  let currentListKey = null;

  for (const line of fmBlock.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const listMatch = /^\s*-\s+(.*)$/.exec(line);
    if (listMatch && currentListKey) {
      data[currentListKey].push(stripQuotes(listMatch[1].trim()));
      continue;
    }

    currentListKey = null;
    const kvMatch = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (!kvMatch) continue;

    const [, key, rawVal] = kvMatch;
    const val = rawVal.trim();
    if (val === '') {
      data[key] = [];
      currentListKey = key;
    } else if (val === 'true') {
      data[key] = true;
    } else if (val === 'false') {
      data[key] = false;
    } else if (/^-?\d+(\.\d+)?$/.test(val)) {
      data[key] = Number(val);
    } else {
      data[key] = stripQuotes(val);
    }
  }

  return { data, body };
}

function stripQuotes(s) {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function renderInlineMarkdown(text) {
  let out = escapeHtml(text);
  out = out.replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+|\/(?!\/)[^\s)]+|#[^\s)]*|mailto:[^\s)]+)\)/g, (_, label, href) => {
    const destination = safeUrl(href, { allowMailto: true });
    return destination ? `<a href="${escapeHtml(destination)}">${label}</a>` : label;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return out;
}

function markdownToHtml(md) {
  const blocks = md.replace(/\r\n/g, '\n').split(/\n{2,}/);
  const html = [];

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block) continue;

    if (block.startsWith('### ')) {
      html.push(`<h3>${renderInlineMarkdown(block.slice(4).trim())}</h3>`);
    } else if (block.startsWith('## ')) {
      html.push(`<h2>${renderInlineMarkdown(block.slice(3).trim())}</h2>`);
    } else if (block.split('\n').every((line) => line.trim().startsWith('- '))) {
      const items = block
        .split('\n')
        .map((line) => `<li>${renderInlineMarkdown(line.trim().slice(2).trim())}</li>`)
        .join('\n');
      html.push(`<ul>\n${items}\n</ul>`);
    } else {
      const paragraph = block.split('\n').map((l) => l.trim()).join(' ');
      html.push(`<p>${renderInlineMarkdown(paragraph)}</p>`);
    }
  }

  return html.join('\n');
}

// ---------------------------------------------------------------------------
// Load Content Collections
// ---------------------------------------------------------------------------

function loadSiteData() {
  const site = JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, 'site.json'), 'utf8'));
  site.email = safeEmail(site.email);
  const tagsList = JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, 'project-tags', 'tags.json'), 'utf8'));
  const tagMap = new Map(tagsList.map((t) => [t.id, t]));

  const projectsDir = path.join(CONTENT_DIR, 'projects');
  const projectFiles = fs.readdirSync(projectsDir).filter((f) => f.endsWith('.md')).sort();

  const projects = projectFiles.map((file) => {
    const raw = fs.readFileSync(path.join(projectsDir, file), 'utf8');
    const { data, body } = parseFrontmatter(raw);
    const slug = slugify(data.slug || data.name || file.replace(/\.md$/, ''));

    const resolvedTags = (data.serviceTags || []).map((tagId) => {
      const tag = tagMap.get(tagId);
      if (!tag) {
        throw new Error(`Project "${file}" references unknown tag "${tagId}".`);
      }
      return tag;
    });

    return {
      order: Number(data.order ?? 999),
      featuredOnHome: Boolean(data.featuredOnHome),
      name: data.name || slug,
      slug,
      description: data.description || '',
      featuredImage: data.featuredImage || '',
      featuredImageAlt: data.featuredImageAlt || data.name || '',
      serviceTags: resolvedTags,
      client: data.client || '',
      completionDate: data.completionDate || '',
      externalLink: data.externalLink || '',
      bodyHtml: markdownToHtml(body)
    };
  });

  projects.sort((a, b) => a.order - b.order);

  return { site, tagsList, projects };
}

// ---------------------------------------------------------------------------
// Shared View Partials
// ---------------------------------------------------------------------------

function renderMedia({ src, alt, aspect = '3x2', tone = 'light', fetchPriority = '', assetPrefix = '' }) {
  const aspectClass = `media-box media-box--${aspect}`;
  const safeSrc = previewAssetUrl(src, assetPrefix);
  if (safeSrc) {
    const [width, height] = ({ '16x10': [1600, 1000], '3x2': [1200, 800], '3x4': [900, 1200], '1x1': [1000, 1000] })[aspect] || [1200, 800];
    const priorityAttr = fetchPriority ? ` fetchpriority="${fetchPriority}"` : ' loading="lazy"';
    return `<div class="${aspectClass}"><img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(alt)}" width="${width}" height="${height}" decoding="async"${priorityAttr} /></div>`;
  }
  const modClass = tone === 'dark'
    ? 'media-placeholder media-placeholder--dark'
    : tone === 'burgundy'
      ? 'media-placeholder media-placeholder--burgundy'
      : 'media-placeholder';

  return `<div class="${aspectClass}"><div class="${modClass}" aria-hidden="true"></div></div>`;
}

function renderTagList(tags, variant = 'dark') {
  return `
    <ul class="tag-list">
      ${tags.map((tag) => `<li class="tag tag--${variant}">${escapeHtml(tag.name)}</li>`).join('')}
    </ul>
  `;
}

function renderLayout({ site, title, description, activeNavKey, bodyHtml, assetPrefix = '' }) {
  const logoPath = inlineLocalImage(site.logoPath) || previewAssetUrl(site.logoPath, assetPrefix) || `${assetPrefix}images/brand-marinade-logo.png`;
  const navLinks = site.nav.map((item) => {
    const isCurrent = item.key === activeNavKey;
    const currentAttr = isCurrent ? ' aria-current="page"' : '';
    const activeClass = isCurrent ? ' is-active' : '';
    return `<li><a class="site-nav__link${activeClass}" data-nav-key="${escapeHtml(item.key)}" href="${escapeHtml(internalHref(item.href, assetPrefix))}"${currentAttr}>${escapeHtml(item.label)}</a></li>`;
  }).join('\n');

  const mobileNavLinks = site.nav.map((item) => {
    const isCurrent = item.key === activeNavKey;
    const currentAttr = isCurrent ? ' aria-current="page"' : '';
    const activeClass = isCurrent ? ' is-active' : '';
    return `<li><a class="mobile-nav__link${activeClass}" data-nav-key="${escapeHtml(item.key)}" href="${escapeHtml(internalHref(item.href, assetPrefix))}"${currentAttr}>${escapeHtml(item.label)}</a></li>`;
  }).join('\n');

  const footerLinks = site.nav.map((item) =>
    `<li><a class="site-footer__link" href="${escapeHtml(internalHref(item.href, assetPrefix))}">${escapeHtml(item.label)}</a></li>`
  ).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="referrer" content="strict-origin-when-cross-origin" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600&display=swap" />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Sharp:opsz,wght,FILL,GRAD@20..48,300,0,0" />
  <style>${standaloneStyles()}</style>
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to content</a>

  <header class="site-nav">
    <div class="container site-nav__inner">
      <a class="brand-logo" href="${escapeHtml(internalHref('/', assetPrefix))}" aria-label="${escapeHtml(site.studioName)} home">
        <img src="${escapeHtml(logoPath)}" alt="${escapeHtml(site.logoAlt)}" width="972" height="429" />
      </a>
      <nav aria-label="Primary navigation">
        <ul class="site-nav__links">
          ${navLinks}
        </ul>
      </nav>
      <button
        type="button"
        class="site-nav__toggle"
        data-nav-toggle
        aria-expanded="false"
        aria-controls="mobile-navigation"
        aria-label="Open navigation menu"
      >
        <span class="material-symbols-sharp" aria-hidden="true">menu</span>
      </button>
    </div>
  </header>

  <div id="mobile-navigation" class="mobile-nav" data-mobile-nav hidden>
    <nav aria-label="Mobile navigation">
      <ul class="mobile-nav__list">
        ${mobileNavLinks}
      </ul>
    </nav>
  </div>

  <main id="main-content">
    ${bodyHtml}
  </main>

  <footer class="site-footer">
    <div class="container">
      <div class="site-footer__top">
        <a class="brand-logo" href="${escapeHtml(internalHref('/', assetPrefix))}" aria-label="${escapeHtml(site.studioName)} home">
          <img src="${escapeHtml(logoPath)}" alt="${escapeHtml(site.logoAlt)}" width="972" height="429" />
        </a>
        <nav aria-label="Footer navigation">
          <ul class="site-footer__nav">
            ${footerLinks}
          </ul>
        </nav>
      </div>
      <div class="site-footer__bottom">
        <p class="site-footer__legal">${escapeHtml(site.copyright)}</p>
        <nav class="legal-nav" aria-label="Legal and privacy">
          <a href="${escapeHtml(internalHref('/privacy-policy/', assetPrefix))}">Privacy policy</a>
          <a href="${escapeHtml(internalHref('/terms-and-conditions/', assetPrefix))}">Terms and conditions</a>
          <a href="${escapeHtml(internalHref('/cookie-policy/', assetPrefix))}">Cookie policy</a>
          <button type="button" data-cookie-settings>Cookie settings</button>
        </nav>
      </div>
    </div>
  </footer>

  <nav class="contact-quick-actions" aria-label="Contact the studio">
    <a class="contact-quick-actions__link" href="https://wa.me/919820236928?text=Hello%2C%20I%E2%80%99d%20like%20to%20ask%20about%20your%20brand%20identity%20services." target="_blank" rel="noopener noreferrer" aria-label="Chat with The Brand Marinade on WhatsApp">
      <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><path d="M16 3.5a12 12 0 0 0-10.2 18.3L4.2 28l6.4-1.7A12 12 0 1 0 16 3.5Z"/><path d="M12 10.2c-.3-.7-.7-.7-1-.7h-.8c-.3 0-.8.1-1.2.6-.4.4-1.5 1.4-1.5 3.4s1.5 3.9 1.7 4.2c.2.3 2.9 4.6 7.1 6.2 3.5 1.4 4.2 1.1 5 .9.8-.1 2.5-1 2.8-1.9.4-.9.4-1.7.3-1.9-.1-.2-.4-.3-.9-.6s-2.5-1.2-2.9-1.4c-.4-.1-.7-.2-1 .3-.3.5-1.1 1.4-1.4 1.7-.3.3-.5.4-1 .1-.5-.2-1.9-.7-3.6-2.2-1.3-1.2-2.2-2.6-2.5-3.1-.3-.5 0-.7.2-.9l.7-.8c.2-.3.3-.5.5-.8.1-.3 0-.6 0-.8l-1.3-2.6Z"/></svg>
      <span>WhatsApp</span>
    </a>
    <a class="contact-quick-actions__link" href="tel:+919820236928" aria-label="Call The Brand Marinade at +91 98202 36928">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 3h3l2 5-2 1.5a15 15 0 0 0 6.5 6.5L16 14l5 2v3c0 1.1-.9 2-2 2C10.2 21 3 13.8 3 5c0-1.1.9-2 2-2Z"/></svg>
      <span>Call</span>
    </a>
    <a class="contact-quick-actions__link" href="mailto:hello@thebrandmarinade.com" aria-label="Email The Brand Marinade">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="m4 7 8 6 8-6"/></svg>
      <span>Email</span>
    </a>
  </nav>

  <aside class="cookie-banner" data-cookie-banner role="region" aria-labelledby="cookie-heading" aria-describedby="cookie-description" hidden>
    <div class="cookie-banner__copy">
      <h2 id="cookie-heading">Your privacy choices</h2>
      <p id="cookie-description">Necessary storage remembers this choice. Optional, first-party analytics counts page visits only if you allow it. <a href="${escapeHtml(internalHref('/cookie-policy/', assetPrefix))}">Cookie details</a></p>
      <p class="cookie-banner__status" data-cookie-status role="status" aria-live="polite"></p>
    </div>
    <div class="cookie-banner__actions">
      <button type="button" class="btn btn--secondary" data-cookie-necessary>Necessary only</button>
      <button type="button" class="btn btn--primary" data-cookie-accept>Allow analytics</button>
    </div>
  </aside>

  <script src="${assetPrefix}scripts/main.js" defer></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Page Templates (4 Pages)
// ---------------------------------------------------------------------------

function buildHomePage(site, tagsList, projects) {
  const featured = projects.filter((p) => p.featuredOnHome).slice(0, 4);
  const selectedProjects = featured.length === 4 ? featured : projects.slice(0, 4);

  const heroPhoto = previewAssetUrl(site.images.hero, './');
  const heroMonogram = inlineLocalImage(site.heroMonogram) || previewAssetUrl(site.heroMonogram, './');
  const hasHeroPhoto = Boolean(heroPhoto);
  const heroSectionHtml = hasHeroPhoto
    ? `
      <section class="hero__surface scheme-burgundy" data-hero-surface aria-labelledby="hero-heading">
        <div class="hero__backdrop"><img src="${escapeHtml(heroPhoto)}" alt="${escapeHtml(site.images.heroAlt)}" width="2000" height="1200" fetchpriority="high" /></div>
        <div class="hero__overlay" aria-hidden="true"></div>
        <div class="container hero__content">
          <div class="hero__text">
            <h1 id="hero-heading">Brand identity for companies outgrowing their look.</h1>
            <p class="lead">Strategy, name, identity, and the guidelines that keep it consistent long after launch. One studio, start to finish.</p>
            <div class="btn-group">
              <a class="btn btn--primary" href="${escapeHtml(internalHref('/projects/', './'))}">See the work</a>
            </div>
          </div>
        </div>
      </section>
    `
    : `
      <section class="hero__surface scheme-burgundy" data-hero-surface aria-labelledby="hero-heading">
        <div class="container hero__content">
          <div class="hero__grid">
            <div class="hero__text">
              <h1 id="hero-heading">Brand identity for companies outgrowing their look.</h1>
              <p class="lead">Strategy, name, identity, and the guidelines that keep it consistent long after launch. One studio, start to finish.</p>
              <div class="btn-group">
                <a class="btn btn--primary" href="${escapeHtml(internalHref('/projects/', './'))}">See the work</a>
              </div>
            </div>
            <div class="hero__brand-mark">
              ${heroMonogram ? `<img class="hero__monogram" src="${escapeHtml(heroMonogram)}" alt="${escapeHtml(site.heroMonogramAlt)}" width="646" height="647" fetchpriority="high" />` : ''}
            </div>
          </div>
        </div>
      </section>
    `;

  const featuredCardsHtml = selectedProjects.map((project) => `
    <a class="featured-card" href="${escapeHtml(internalHref(`/project/${project.slug}/`, './'))}">
      ${renderMedia({
        src: project.featuredImage,
        alt: project.featuredImageAlt,
        aspect: '16x10',
        tone: 'dark',
        assetPrefix: './'
      })}
      <div class="featured-card__body">
        <h3 class="featured-card__title">${escapeHtml(project.name)}</h3>
        <p class="featured-card__desc">${escapeHtml(project.description)}</p>
        ${renderTagList(project.serviceTags, 'dark')}
      </div>
    </a>
  `).join('\n');

  const servicesHtml = tagsList.map((service) => `
    <article class="service-item">
      <h3>${escapeHtml(service.name)}</h3>
      <p>${escapeHtml(service.description)}</p>
    </article>
  `).join('\n');

  const processSteps = [
    {
      num: '01',
      title: 'Interrogate',
      desc: 'Interviews, market work and a workshop that end in a written position your team can argue with.'
    },
    {
      num: '02',
      title: 'Design',
      desc: 'Identity routes developed against that position, then narrowed to one and built out across the applications you actually use.'
    },
    {
      num: '03',
      title: 'Hand over',
      desc: 'Guidelines, templates and source files, plus a working session with your team so the system survives its first month without us.'
    }
  ];

  const processHtml = processSteps.map((step) => `
    <article class="process-step">
      <div class="process-step__head">
        <span class="process-step__num">${escapeHtml(step.num)}</span>
      </div>
      <h3>${escapeHtml(step.title)}</h3>
      <p>${escapeHtml(step.desc)}</p>
    </article>
  `).join('\n');

  const bodyHtml = `
    <!-- 1. Hero (Rich Burgundy) -->
    <div class="hero-stage" data-nav-section="home">
      ${heroSectionHtml}
    </div>

    <!-- 2. Selected Work (Pure White + Staggered Obsidian Cards) -->
    <section class="section scheme-white" id="work" aria-labelledby="work-heading">
      <div class="container">
        <div class="section-header">
          <h2 id="work-heading">Selected concept directions.</h2>
          <p class="lead">Illustrative studies showing how the studio might approach different identity challenges.</p>
        </div>
        <div class="stagger-list">
          ${featuredCardsHtml}
        </div>
        <div class="btn-group">
          <a class="btn btn--primary" href="${escapeHtml(internalHref('/projects/', './'))}">See more work</a>
        </div>
      </div>
    </section>

    <div class="container"><hr class="section-divider" /></div>

    <!-- 3. Services (Pure White, Text-Only 2x2 Grid) -->
    <section class="section scheme-white" id="services" data-nav-section="services" aria-labelledby="services-heading">
      <div class="container">
        <div class="section-header">
          <h2 id="services-heading">Four things, done properly.</h2>
          <p class="lead">Take the whole engagement, or come in for a single piece: a name, a refresh, a rollout.</p>
        </div>
        <div class="services-grid">
          ${servicesHtml}
        </div>
      </div>
    </section>

    <div class="container"><hr class="section-divider" /></div>

    <!-- 4. The Studio (Pure White, Portrait Media Right) -->
    <section class="section scheme-white" id="about" data-nav-section="about" aria-labelledby="studio-heading">
      <div class="container">
        <div class="split-grid">
          <div>
            <h2 id="studio-heading">A focused independent studio.</h2>
            <p class="lead">Work directly with the people shaping the strategy and identity, from the first conversation through to the final files.</p>
          </div>
          <div>
            ${renderMedia({
              src: site.images.studioTeam,
              alt: site.images.studioTeamAlt,
              aspect: '3x4',
              tone: 'light',
              assetPrefix: './'
            })}
          </div>
        </div>
      </div>
    </section>

    <div class="container"><hr class="section-divider" /></div>

    <!-- 5. Process (Pure White, Timeline Rail) -->
    <section class="section scheme-white" id="process" aria-labelledby="process-heading">
      <div class="container">
        <div class="section-header">
          <h2 id="process-heading">How a brand gets built here.</h2>
          <p class="lead">Three stages, each ending with something you can hold: a written position, a designed identity, and a system that runs without us.</p>
        </div>
        <div class="process-rail">
          ${processHtml}
        </div>
      </div>
    </section>

    <!-- 6. Contact (Obsidian Black Dark Section) -->
    <section class="section scheme-obsidian" id="contact" data-nav-section="contact" aria-labelledby="contact-heading">
      <div class="container">
        <div class="contact-grid">
          <div>
            <h2 id="contact-heading">Start with the problem.</h2>
            <p class="lead">A short note about your company and what you need is a good place to begin.</p>

            <div class="contact-meta">
              <div class="contact-meta__item">
                <span class="material-symbols-sharp contact-meta__icon" aria-hidden="true">location_on</span>
                <div>
                <span class="contact-meta__label">Studio</span>
                  <p class="contact-meta__value">${escapeHtml(site.location)}</p>
                </div>
              </div>
              <div class="contact-meta__item">
                <span class="material-symbols-sharp contact-meta__icon" aria-hidden="true">mail</span>
                <div>
                  <span class="contact-meta__label">Email</span>
                  <p class="contact-meta__value"><a href="mailto:${escapeHtml(site.email)}">${escapeHtml(site.email)}</a></p>
                </div>
              </div>
            </div>

            <form class="enquiry-form" data-enquiry-form data-endpoint="/api/enquiries" data-contact-email="${escapeHtml(site.email)}" novalidate>
              <div class="field">
                <label for="contact-name">Name <span class="required-note">Required</span></label>
                <input id="contact-name" name="name" type="text" autocomplete="name" placeholder="Your name" aria-describedby="contact-name-error" aria-required="true" required />
                <span class="field__error" id="contact-name-error" data-error-for="contact-name" aria-live="polite"></span>
              </div>
              <div class="field">
                <label for="contact-phone">Phone number <span class="required-note">Required</span></label>
                <div class="phone-input-group">
                  <select id="contact-phone-country" name="phoneCountry" autocomplete="country" aria-label="Country or region calling code" aria-describedby="contact-phone-help contact-phone-country-error" aria-required="true" required>
                    <option value="">Country code</option>
                    ${phoneCountryOptions()}
                  </select>
                  <input id="contact-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="Your phone number" aria-describedby="contact-phone-help contact-phone-error" aria-required="true" required />
                </div>
                <span class="field__help" id="contact-phone-help">Choose your country code. We’ll check that the number is valid for that region.</span>
                <span class="field__error" id="contact-phone-country-error" data-error-for="contact-phone-country" aria-live="polite"></span>
                <span class="field__error" id="contact-phone-error" data-error-for="contact-phone" aria-live="polite"></span>
              </div>
              <div class="field">
                <label for="contact-email">Email <span class="required-note">Required</span></label>
                <input id="contact-email" name="email" type="email" inputmode="email" autocomplete="email" placeholder="you@company.com" aria-describedby="contact-email-error" aria-required="true" required />
                <span class="field__error" id="contact-email-error" data-error-for="contact-email" aria-live="polite"></span>
              </div>
              <div class="field">
                <label for="contact-business">Business name <span class="required-note">Required</span></label>
                <input id="contact-business" name="businessName" type="text" autocomplete="organization" placeholder="Your company or brand" aria-describedby="contact-business-error" aria-required="true" required />
                <span class="field__error" id="contact-business-error" data-error-for="contact-business" aria-live="polite"></span>
              </div>
              <div class="field">
                <label for="contact-website">Website <span class="optional-note">Optional</span></label>
                <input id="contact-website" name="website" type="url" inputmode="url" autocomplete="url" placeholder="https://example.com" aria-describedby="contact-website-error" />
                <span class="field__error" id="contact-website-error" data-error-for="contact-website" aria-live="polite"></span>
              </div>
              <div class="field">
                <label for="contact-service">Service you’re interested in <span class="required-note">Required</span></label>
                <select id="contact-service" name="service" aria-describedby="contact-service-error" aria-required="true" required>
                  <option value="">Choose a service</option>
                  <option value="brand-strategy">Positioning</option>
                  <option value="naming-and-verbal-identity">Naming and voice</option>
                  <option value="visual-identity">Visual identity</option>
                  <option value="guidelines-and-rollout">Brand guidelines and rollout</option>
                  <option value="full-identity">A complete brand identity</option>
                  <option value="not-sure">I’m not sure yet</option>
                </select>
                <span class="field__error" id="contact-service-error" data-error-for="contact-service" aria-live="polite"></span>
              </div>
              <div class="field">
                <label for="contact-business-details">About the business <span class="required-note">Required</span></label>
                <textarea id="contact-business-details" name="businessDetails" placeholder="What does your business do, and who does it serve?" aria-describedby="contact-business-details-error" aria-required="true" required></textarea>
                <span class="field__error" id="contact-business-details-error" data-error-for="contact-business-details" aria-live="polite"></span>
              </div>
              <div class="field">
                <label for="contact-message">What would you like help with? <span class="required-note">Required</span></label>
                <textarea id="contact-message" name="message" placeholder="Tell us what prompted you to get in touch." aria-describedby="contact-message-error" aria-required="true" required></textarea>
                <span class="field__error" id="contact-message-error" data-error-for="contact-message" aria-live="polite"></span>
              </div>
              <div class="field enquiry-form__trap" aria-hidden="true">
                <label for="contact-company-site">Leave this field empty</label>
                <input id="contact-company-site" name="companySite" type="text" tabindex="-1" autocomplete="off" />
              </div>
              <div class="consent-field">
                <input id="contact-consent" name="consent" type="checkbox" value="yes" required aria-describedby="contact-consent-help contact-consent-error" />
                <div>
                  <label for="contact-consent">Use these details to respond to my enquiry</label>
                  <p id="contact-consent-help">We’ll use your contact and business details to respond by email, phone or WhatsApp. They won’t be added to a mailing list. See the <a href="${escapeHtml(internalHref('/privacy-policy/', './'))}">privacy notice</a>.</p>
                  <span class="field__error" id="contact-consent-error" data-error-for="contact-consent" aria-live="polite"></span>
                </div>
              </div>
              <div>
                <button type="submit" class="btn btn--primary" aria-label="Send your enquiry to The Brand Marinade">Send enquiry</button>
              </div>
              <p class="form-status" data-form-status role="status" aria-live="polite" hidden></p>
              <a class="form-whatsapp-followup" data-form-whatsapp hidden target="_blank" rel="noopener noreferrer">Send a copy on WhatsApp</a>
            </form>
          </div>

          <div>
            ${renderMedia({
              src: site.images.studioRoom,
              alt: site.images.studioRoomAlt,
              aspect: '3x4',
              tone: 'dark',
              assetPrefix: './'
            })}
          </div>
        </div>
      </div>
    </section>
  `;

  return renderLayout({
    site,
    title: `${site.studioName} | Brand Identity Studio`,
    description: 'An independent brand identity studio shaping clear strategy, naming, visual identity and practical brand systems.',
    activeNavKey: 'home',
    assetPrefix: './',
    bodyHtml
  });
}

function buildLegalPage(site, title, description, content, assetPrefix = '../') {
  const bodyHtml = `
    <section class="page-header scheme-burgundy" aria-labelledby="legal-heading">
      <div class="container page-heading">
        <h1 id="legal-heading">${escapeHtml(title)}</h1>
        <p class="lead">${escapeHtml(description)}</p>
      </div>
    </section>
    <section class="section scheme-white">
      <div class="container"><article class="prose legal-copy">${markdownToHtml(content)}</article></div>
    </section>
  `;
  return renderLayout({ site, title: `${title} | ${site.studioName}`, description, activeNavKey: '', bodyHtml, assetPrefix });
}

function renderArchiveCards(projects, assetPrefix = '') {
  return projects.map((project) => `
    <a class="archive-card" data-service-ids="${escapeHtml(project.serviceTags.map((tag) => tag.id).join(' '))}" href="${escapeHtml(internalHref(`/project/${project.slug}/`, assetPrefix))}">
      ${renderMedia({
        src: project.featuredImage,
        alt: project.featuredImageAlt,
        aspect: '3x2',
        tone: 'light',
        assetPrefix
      })}
      <div class="archive-card__body">
        <h2 class="archive-card__title">${escapeHtml(project.name)}</h2>
        <p class="archive-card__desc">${escapeHtml(project.description)}</p>
        ${renderTagList(project.serviceTags, 'light')}
      </div>
    </a>
  `).join('\n');
}

function renderProjectFilters(tagsList, projects, archiveId) {
  const usedServices = new Set(projects.flatMap((project) => project.serviceTags.map((tag) => tag.id)));
  const options = tagsList
    .filter((tag) => usedServices.has(tag.id))
    .map((tag) => `<option value="${escapeHtml(tag.id)}">${escapeHtml(tag.name)}</option>`)
    .join('\n');

  return `
    <div class="project-filter" data-project-filter-panel hidden>
      <label for="${archiveId}-filter">
        <span>Filter by service</span>
        <select id="${archiveId}-filter" data-work-filter aria-controls="${archiveId}">
          <option value="all">All services</option>
          ${options}
        </select>
      </label>
      <p class="project-filter__count" data-filter-count="${archiveId}" role="status" aria-live="polite">${projects.length} ${projects.length === 1 ? 'project' : 'projects'}</p>
    </div>
    <p class="project-filter__empty" data-filter-empty="${archiveId}" role="status" hidden>No projects match that service. Choose another filter.</p>
  `;
}

function buildProjectsPage(site, projects, tagsList) {
  const tenProjects = projects.slice(0, 10);
  const bodyHtml = `
    <!-- 1. Page Header (Rich Burgundy) -->
    <section class="page-header scheme-burgundy" aria-labelledby="projects-heading">
      <div class="container page-heading">
        <h1 id="projects-heading">Illustrative concepts.</h1>
        <p class="lead">These studies are not commissioned client work. Filter by service to explore the kinds of identity challenges the studio works on.</p>
      </div>
    </section>

    <!-- 2. Concepts + 3. Further reading (Pure White) -->
    <section class="section scheme-white" aria-label="Featured project archive">
      <div class="container">
        ${renderProjectFilters(tagsList, tenProjects, 'featured-archive')}
        <div class="archive-grid" id="featured-archive">
          ${renderArchiveCards(tenProjects, '../')}
        </div>

        <div class="keep-going">
          <h2>Explore the complete concept archive.</h2>
          <p class="lead">Browse the studies, or get in touch to discuss an identity project of your own.</p>
          <div class="btn-group">
            <a class="btn btn--primary" href="${escapeHtml(internalHref('/projects/all-projects/', '../'))}">See all projects</a>
            <a class="btn btn--secondary" href="${escapeHtml(internalHref('/#contact', '../'))}">Start an enquiry</a>
          </div>
        </div>
      </div>
    </section>

    <!-- 4. Project enquiry (Rich Burgundy) -->
    <section class="deck-band scheme-white" aria-labelledby="deck-heading">
      <div class="container">
        <div class="deck-box scheme-burgundy" id="studio-deck">
          <div>
            ${renderMedia({
              src: site.images.studioDeck,
              alt: site.images.studioDeckAlt,
              aspect: '1x1',
              tone: 'burgundy',
              assetPrefix: '../'
            })}
          </div>
          <div>
            <h2 id="deck-heading">Have an identity project in mind?</h2>
            <p class="lead">Tell us what your business is working through and we can start with a conversation.</p>
            <a class="btn btn--primary" href="${escapeHtml(internalHref('/#contact', '../'))}">Start an enquiry</a>
          </div>
        </div>
      </div>
    </section>
  `;

  return renderLayout({
    site,
    title: `Projects | ${site.studioName}`,
    description: 'Illustrative brand identity concepts from The Brand Marinade.',
    activeNavKey: 'projects',
    assetPrefix: '../',
    bodyHtml
  });
}

function buildAllProjectsPage(site, projects, tagsList) {
  const bodyHtml = `
    <!-- 1. Page Header (Rich Burgundy) -->
    <section class="page-header scheme-burgundy" aria-labelledby="all-projects-heading">
      <div class="container page-heading">
        <h1 id="all-projects-heading">Complete concept archive.</h1>
        <p class="lead">Illustrative design studies, not commissioned projects or client endorsements. Open a concept to see the direction explored.</p>
      </div>
    </section>

    <!-- 2. Every Project (Pure White) -->
    <section class="section scheme-white" aria-label="Complete project archive">
      <div class="container">
        <p class="concept-disclosure">Every project shown here is an illustrative concept, not commissioned client work or a reported business result.</p>
        ${renderProjectFilters(tagsList, projects, 'complete-archive')}
        <div class="archive-grid" id="complete-archive">
        ${renderArchiveCards(projects, '../../')}
        </div>
      </div>
    </section>
  `;

  return renderLayout({
    site,
    title: `All Projects | ${site.studioName}`,
    description: 'Complete archive of illustrative identity concepts from The Brand Marinade.',
    activeNavKey: 'projects',
    assetPrefix: '../../',
    bodyHtml
  });
}

function buildProjectDetailPage(site, project, prevProject, nextProject) {
  const externalHref = safeExternalUrl(project.externalLink);
  const externalRow = externalHref
    ? `
      <div>
        <span class="project-hero-meta__label">External link</span>
        <span class="project-hero-meta__val"><a href="${escapeHtml(externalHref)}" target="_blank" rel="noopener noreferrer">Visit project</a></span>
      </div>
    `
    : '';

  const pagerHtml = (prevProject || nextProject)
    ? `
      <nav class="project-pager" aria-label="Project navigation">
        ${prevProject ? `
          <a class="project-pager__link" href="${escapeHtml(internalHref(`/project/${prevProject.slug}/`, '../../'))}">
            <span class="project-pager__eyebrow">Previous project</span>
            <span class="project-pager__title">${escapeHtml(prevProject.name)}</span>
          </a>
        ` : ''}
        ${nextProject ? `
          <a class="project-pager__link project-pager__link--next" href="${escapeHtml(internalHref(`/project/${nextProject.slug}/`, '../../'))}">
            <span class="project-pager__eyebrow">Next project</span>
            <span class="project-pager__title">${escapeHtml(nextProject.name)}</span>
          </a>
        ` : ''}
      </nav>
    `
    : '';

  const bodyHtml = `
    <!-- 1. Project Header (Rich Burgundy) -->
    <section class="page-header scheme-burgundy" aria-labelledby="project-heading">
      <div class="container">
        <a class="back-link" href="${escapeHtml(internalHref('/projects/', '../../'))}">
          <span class="material-symbols-sharp" aria-hidden="true">arrow_back</span>
          <span>All projects</span>
        </a>
        <h1 id="project-heading">${escapeHtml(project.name)}</h1>
        <p class="lead">${escapeHtml(project.description)}</p>
        <p class="concept-disclosure concept-disclosure--dark">Illustrative concept direction. This is not a client commission or a measured result.</p>

        <div class="project-service-tags">
          ${renderTagList(project.serviceTags, 'burgundy')}
        </div>

        <div class="project-hero-meta">
          ${project.client ? `
            <div>
              <span class="project-hero-meta__label">Client</span>
              <span class="project-hero-meta__val">${escapeHtml(project.client)}</span>
            </div>
          ` : ''}
          ${project.completionDate ? `
            <div>
              <span class="project-hero-meta__label">Completed</span>
              <span class="project-hero-meta__val">${escapeHtml(formatMonthYear(project.completionDate))}</span>
            </div>
          ` : ''}
          ${externalRow}
        </div>

        <div class="project-hero-media">
          ${renderMedia({
            src: project.featuredImage,
            alt: project.featuredImageAlt,
            aspect: '3x2',
            tone: 'burgundy',
            fetchPriority: 'high',
            assetPrefix: '../../'
          })}
        </div>
      </div>
    </section>

    <!-- 2. Project Long-Form Body (Pure White) -->
    <section class="section scheme-white">
      <div class="container">
        <article class="prose">
          ${project.bodyHtml}
        </article>
        ${pagerHtml}
        <div class="project-enquiry-cta">
          <p>Have a similar brand challenge? Tell us what your business needs.</p>
          <a class="btn btn--primary" href="${escapeHtml(internalHref('/#contact', '../../'))}">Start an enquiry</a>
        </div>
      </div>
    </section>
  `;

  return renderLayout({
    site,
    title: `${project.name} | ${site.studioName}`,
    description: project.description,
    activeNavKey: 'projects',
    assetPrefix: '../../',
    bodyHtml
  });
}

// ---------------------------------------------------------------------------
// Build Execution
// ---------------------------------------------------------------------------

function writePage(relPath, html) {
  const fullPath = path.join(DIST_DIR, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, html.replace(/[\t ]+\n/g, '\n'), 'utf8');
}

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export function build() {
  const { site, tagsList, projects } = loadSiteData();

  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DIST_DIR, { recursive: true });

  // Copy static assets and styles/scripts
  copyDir(PUBLIC_DIR, DIST_DIR);
  copyDir(path.join(SRC_DIR, 'styles'), path.join(DIST_DIR, 'styles'));
  copyDir(path.join(SRC_DIR, 'scripts'), path.join(DIST_DIR, 'scripts'));

  // 1. Home (/)
  writePage('index.html', buildHomePage(site, tagsList, projects));

  // 2. Projects (/projects)
  writePage(path.join('projects', 'index.html'), buildProjectsPage(site, projects, tagsList));

  // 3. All Projects (/projects/all-projects)
  writePage(path.join('projects', 'all-projects', 'index.html'), buildAllProjectsPage(site, projects, tagsList));

  const legalPages = [
    ['privacy-policy', 'privacy', 'Privacy policy', 'What the site collects, why it is used, and how to make a request.'],
    ['terms-and-conditions', 'terms', 'Terms and conditions', 'Terms for using this website and reading its illustrative project concepts.'],
    ['cookie-policy', 'cookies', 'Cookie policy', 'How essential preference storage and optional analytics work on this site.']
  ];
  for (const [slug, contentSlug, title, description] of legalPages) {
    const content = fs.readFileSync(path.join(CONTENT_DIR, 'legal', `${contentSlug}.md`), 'utf8');
    writePage(path.join(slug, 'index.html'), buildLegalPage(site, title, description, content));
  }

  // 4. Individual CMS Project Pages (/project/{slug})
  projects.forEach((project, idx) => {
    const prev = idx > 0 ? projects[idx - 1] : null;
    const next = idx < projects.length - 1 ? projects[idx + 1] : null;
    writePage(
      path.join('project', project.slug, 'index.html'),
      buildProjectDetailPage(site, project, prev, next)
    );
  });

  console.log(`Built ${projects.length + 6} HTML pages into dist/ (${projects.length} illustrative concepts).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build();
