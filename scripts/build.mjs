import fs from 'node:fs';
import path from 'node:path';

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
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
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
  const tagsList = JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, 'project-tags', 'tags.json'), 'utf8'));
  const tagMap = new Map(tagsList.map((t) => [t.id, t]));

  const projectsDir = path.join(CONTENT_DIR, 'projects');
  const projectFiles = fs.readdirSync(projectsDir).filter((f) => f.endsWith('.md')).sort();

  const projects = projectFiles.map((file) => {
    const raw = fs.readFileSync(path.join(projectsDir, file), 'utf8');
    const { data, body } = parseFrontmatter(raw);
    const slug = data.slug || slugify(data.name || file.replace(/\.md$/, ''));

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

function renderMedia({ src, alt, aspect = '3x2', tone = 'light', fetchPriority = '' }) {
  const aspectClass = `media-box media-box--${aspect}`;
  if (src && src.trim() !== '') {
    const priorityAttr = fetchPriority ? ` fetchpriority="${fetchPriority}"` : ' loading="lazy"';
    return `<div class="${aspectClass}"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" decoding="async"${priorityAttr} /></div>`;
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

function renderLayout({ site, title, description, activeNavKey, bodyHtml }) {
  const navLinks = site.nav.map((item) => {
    const isCurrent = item.key === activeNavKey;
    const currentAttr = isCurrent ? ' aria-current="page"' : '';
    const activeClass = isCurrent ? ' is-active' : '';
    return `<li><a class="site-nav__link${activeClass}" data-nav-key="${escapeHtml(item.key)}" href="${escapeHtml(item.href)}"${currentAttr}>${escapeHtml(item.label)}</a></li>`;
  }).join('\n');

  const mobileNavLinks = site.nav.map((item) => {
    const isCurrent = item.key === activeNavKey;
    const currentAttr = isCurrent ? ' aria-current="page"' : '';
    const activeClass = isCurrent ? ' is-active' : '';
    return `<li><a class="mobile-nav__link${activeClass}" data-nav-key="${escapeHtml(item.key)}" href="${escapeHtml(item.href)}"${currentAttr}>${escapeHtml(item.label)}</a></li>`;
  }).join('\n');

  const footerLinks = site.nav.map((item) =>
    `<li><a class="site-footer__link" href="${escapeHtml(item.href)}">${escapeHtml(item.label)}</a></li>`
  ).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700&display=swap" />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Sharp:opsz,wght,FILL,GRAD@20..48,300,0,0" />
  <link rel="stylesheet" href="/styles/tokens.css" />
  <link rel="stylesheet" href="/styles/main.css" />
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to content</a>

  <header class="site-nav">
    <div class="container site-nav__inner">
      <a class="brand-logo" href="/" aria-label="${escapeHtml(site.studioName)} home">
        <img src="${escapeHtml(site.logoPath)}" alt="${escapeHtml(site.logoAlt)}" width="144" height="64" />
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

  <div id="mobile-navigation" class="mobile-nav" data-mobile-nav>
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
        <a class="brand-logo" href="/" aria-label="${escapeHtml(site.studioName)} home">
          <img src="${escapeHtml(site.logoPath)}" alt="${escapeHtml(site.logoAlt)}" width="160" height="71" />
        </a>
        <nav aria-label="Footer navigation">
          <ul class="site-footer__nav">
            ${footerLinks}
          </ul>
        </nav>
      </div>
      <div class="site-footer__bottom">
        <p class="site-footer__legal">${escapeHtml(site.copyright)}</p>
      </div>
    </div>
  </footer>

  <script src="/scripts/main.js" defer></script>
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

  const hasHeroPhoto = Boolean(site.images.hero && site.images.hero.trim() !== '');
  const heroSectionHtml = hasHeroPhoto
    ? `
      <section class="hero__surface scheme-burgundy" data-hero-surface aria-labelledby="hero-heading">
        <div class="hero__backdrop"><img src="${escapeHtml(site.images.hero)}" alt="${escapeHtml(site.images.heroAlt)}" fetchpriority="high" /></div>
        <div class="hero__overlay" aria-hidden="true"></div>
        <div class="container hero__content">
          <div class="hero__text">
            <p class="eyebrow">Brand identity studio</p>
            <h1 id="hero-heading">Brand strategy and identity for companies that have outgrown their look.</h1>
            <p class="lead">Strategy, name, identity, and the guidelines that keep it consistent long after launch. One studio, start to finish.</p>
            <div class="btn-group">
              <a class="btn btn--primary" href="/projects/">See the work</a>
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
              <p class="eyebrow">Brand identity studio</p>
              <h1 id="hero-heading">Brand strategy and identity for companies that have outgrown their look.</h1>
              <p class="lead">Strategy, name, identity, and the guidelines that keep it consistent long after launch. One studio, start to finish.</p>
              <div class="btn-group">
                <a class="btn btn--primary" href="/projects/">See the work</a>
              </div>
            </div>
            <div class="hero__empty-frame" aria-hidden="true"></div>
          </div>
        </div>
      </section>
    `;

  const featuredCardsHtml = selectedProjects.map((project) => `
    <a class="featured-card" href="/project/${escapeHtml(project.slug)}/">
      ${renderMedia({
        src: project.featuredImage,
        alt: project.featuredImageAlt,
        aspect: '16x10',
        tone: 'dark'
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
      icon: 'forum',
      title: 'Interrogate',
      desc: 'Interviews, market work and a workshop that end in a written position your team can argue with.'
    },
    {
      num: '02',
      icon: 'grid_view',
      title: 'Design',
      desc: 'Identity routes developed against that position, then narrowed to one and built out across the applications you actually use.'
    },
    {
      num: '03',
      icon: 'inventory_2',
      title: 'Hand over',
      desc: 'Guidelines, templates and source files, plus a working session with your team so the system survives its first month without us.'
    }
  ];

  const processHtml = processSteps.map((step) => `
    <article class="process-step">
      <div class="process-step__head">
        <span class="process-step__num">${escapeHtml(step.num)}</span>
        <span class="material-symbols-sharp process-step__icon" aria-hidden="true">${escapeHtml(step.icon)}</span>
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
          <p class="eyebrow">Selected work</p>
          <h2 id="work-heading">Work we would lead with.</h2>
          <p class="lead">Four identities, four different problems. The rest of the archive is one click away.</p>
        </div>
        <div class="stagger-list">
          ${featuredCardsHtml}
        </div>
        <div class="btn-group">
          <a class="btn btn--primary" href="/projects/">See more work</a>
        </div>
      </div>
    </section>

    <div class="container"><hr class="section-divider" /></div>

    <!-- 3. Services (Pure White, Text-Only 2x2 Grid) -->
    <section class="section scheme-white" id="services" data-nav-section="services" aria-labelledby="services-heading">
      <div class="container">
        <div class="section-header">
          <p class="eyebrow">Services</p>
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
            <p class="eyebrow">The studio</p>
            <h2 id="studio-heading">A small studio, on purpose.</h2>
            <p class="lead">Every project runs with the same two people from the first workshop to the final file, which is why we take on three or four identities at a time rather than ten.</p>
          </div>
          <div>
            ${renderMedia({
              src: site.images.studioTeam,
              alt: site.images.studioTeamAlt,
              aspect: '3x4',
              tone: 'light'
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
          <p class="eyebrow">Process</p>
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
            <p class="eyebrow">Contact</p>
            <h2 id="contact-heading">Start with the problem.</h2>
            <p class="lead">A short note on the company and what is no longer working is enough to begin. We reply within two working days.</p>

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

            <form class="enquiry-form" data-enquiry-form novalidate>
              <div class="field">
                <label for="contact-name">Name</label>
                <input id="contact-name" name="name" type="text" autocomplete="name" placeholder="Your name" aria-describedby="contact-name-error" required />
                <span class="field__error" id="contact-name-error" data-error-for="contact-name" aria-live="polite"></span>
              </div>
              <div class="field">
                <label for="contact-email">Email</label>
                <input id="contact-email" name="email" type="email" autocomplete="email" placeholder="you@company.com" aria-describedby="contact-email-error" required />
                <span class="field__error" id="contact-email-error" data-error-for="contact-email" aria-live="polite"></span>
              </div>
              <div class="field">
                <label for="contact-message">Message</label>
                <textarea id="contact-message" name="message" placeholder="Tell us about your company and what has changed." aria-describedby="contact-message-error" required></textarea>
                <span class="field__error" id="contact-message-error" data-error-for="contact-message" aria-live="polite"></span>
              </div>
              <div>
                <button type="submit" class="btn btn--primary">Send enquiry</button>
              </div>
              <div class="form-status" data-form-status role="status" aria-live="polite">
                Thank you. We will come back to you within two working days.
              </div>
            </form>
          </div>

          <div>
            ${renderMedia({
              src: site.images.studioRoom,
              alt: site.images.studioRoomAlt,
              aspect: '3x4',
              tone: 'dark'
            })}
          </div>
        </div>
      </div>
    </section>
  `;

  return renderLayout({
    site,
    title: `${site.studioName} — Brand Strategy and Identity`,
    description: 'A two-person brand identity studio for companies that have outgrown their look. Strategy, naming, visual identity, guidelines and rollout.',
    activeNavKey: 'home',
    bodyHtml
  });
}

function renderArchiveCards(projects) {
  return projects.map((project) => `
    <a class="archive-card" href="/project/${escapeHtml(project.slug)}/">
      ${renderMedia({
        src: project.featuredImage,
        alt: project.featuredImageAlt,
        aspect: '3x2',
        tone: 'light'
      })}
      <div class="archive-card__body">
        <h2 class="archive-card__title">${escapeHtml(project.name)}</h2>
        <p class="archive-card__desc">${escapeHtml(project.description)}</p>
        ${renderTagList(project.serviceTags, 'light')}
      </div>
    </a>
  `).join('\n');
}

function buildProjectsPage(site, projects) {
  const tenProjects = projects.slice(0, 10);

  const deckAction = site.deckFile
    ? `<a class="btn btn--primary" href="${escapeHtml(site.deckFile)}" download>Download the deck (PPT)</a>`
    : `<button type="button" class="btn btn--primary" data-deck-pending-btn>Download the deck (PPT)</button>
       <p class="deck-note" data-deck-pending-note role="status" aria-live="polite">The studio deck PPT file has not been uploaded yet. Email <a href="mailto:${escapeHtml(site.email)}">${escapeHtml(site.email)}</a> to request a copy.</p>`;

  const bodyHtml = `
    <!-- 1. Page Header (Rich Burgundy) -->
    <section class="page-header scheme-burgundy" aria-labelledby="projects-heading">
      <div class="container section-header--center">
        <p class="eyebrow">Projects</p>
        <h1 id="projects-heading">All of the work.</h1>
        <p class="lead">Ten projects, grouped by the service each one came under. The landing page shows four. The complete archive is one click further.</p>
      </div>
    </section>

    <!-- 2. Ten Projects + 3. End of List (Pure White) -->
    <section class="section scheme-white" aria-label="Featured project archive">
      <div class="container">
        <div class="archive-grid">
          ${renderArchiveCards(tenProjects)}
        </div>

        <div class="keep-going">
          <p class="eyebrow">Keep going</p>
          <h2>Ten is not all of it.</h2>
          <p class="lead">The complete archive holds every project we have kept. Or take the deck and read the studio at your own pace.</p>
          <div class="btn-group">
            <a class="btn btn--primary" href="/projects/all-projects/">See all projects</a>
            <a class="btn btn--secondary" href="#studio-deck">Download the deck (PPT)</a>
          </div>
        </div>
      </div>
    </section>

    <!-- 4. Studio Deck (Highlighted Rich Burgundy Box) -->
    <section class="deck-band scheme-white" aria-labelledby="deck-heading">
      <div class="container">
        <div class="deck-box scheme-burgundy" id="studio-deck">
          <div>
            ${renderMedia({
              src: site.images.studioDeck,
              alt: site.images.studioDeckAlt,
              aspect: '1x1',
              tone: 'burgundy'
            })}
          </div>
          <div>
            <p class="eyebrow">Studio deck</p>
            <h2 id="deck-heading">The whole studio, in twelve slides.</h2>
            <p class="lead">Who we are, how we work and the work itself. Read it here, or take the PPT with you to share with your team or your client.</p>
            ${deckAction}
          </div>
        </div>
      </div>
    </section>
  `;

  return renderLayout({
    site,
    title: `Projects — ${site.studioName}`,
    description: 'Ten recent brand strategy, naming, visual identity and rollout projects from The Brand Marinade.',
    activeNavKey: 'projects',
    bodyHtml
  });
}

function buildAllProjectsPage(site, projects) {
  const bodyHtml = `
    <!-- 1. Page Header (Rich Burgundy) -->
    <section class="page-header scheme-burgundy" aria-labelledby="all-projects-heading">
      <div class="container section-header--center">
        <p class="eyebrow">All projects</p>
        <h1 id="all-projects-heading">Everything we have made.</h1>
        <p class="lead">The complete archive in the order it was made. Open any project to read the brief behind it.</p>
      </div>
    </section>

    <!-- 2. Every Project (Pure White) -->
    <section class="section scheme-white" aria-label="Complete project archive">
      <div class="container">
        <div class="archive-grid">
          ${renderArchiveCards(projects)}
        </div>
      </div>
    </section>
  `;

  return renderLayout({
    site,
    title: `All Projects — ${site.studioName}`,
    description: 'Complete archive of brand strategy, naming, visual identity and rollout work by The Brand Marinade.',
    activeNavKey: 'projects',
    bodyHtml
  });
}

function buildProjectDetailPage(site, project, prevProject, nextProject) {
  const externalRow = project.externalLink
    ? `
      <div>
        <span class="project-hero-meta__label">External link</span>
        <span class="project-hero-meta__val"><a href="${escapeHtml(project.externalLink)}" target="_blank" rel="noopener noreferrer">Visit project</a></span>
      </div>
    `
    : '';

  const pagerHtml = (prevProject || nextProject)
    ? `
      <nav class="project-pager" aria-label="Project navigation">
        ${prevProject ? `
          <a class="project-pager__link" href="/project/${escapeHtml(prevProject.slug)}/">
            <span class="project-pager__eyebrow">Previous project</span>
            <span class="project-pager__title">${escapeHtml(prevProject.name)}</span>
          </a>
        ` : ''}
        ${nextProject ? `
          <a class="project-pager__link project-pager__link--next" href="/project/${escapeHtml(nextProject.slug)}/">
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
        <a class="back-link" href="/projects/">
          <span class="material-symbols-sharp" aria-hidden="true">arrow_back</span>
          <span>All projects</span>
        </a>
        <h1 id="project-heading">${escapeHtml(project.name)}</h1>
        <p class="lead">${escapeHtml(project.description)}</p>

        <div style="margin-top: 1.5rem;">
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
            fetchPriority: 'high'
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
      </div>
    </section>
  `;

  return renderLayout({
    site,
    title: `${project.name} — ${site.studioName}`,
    description: project.description,
    activeNavKey: 'projects',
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
  writePage(path.join('projects', 'index.html'), buildProjectsPage(site, projects));

  // 3. All Projects (/projects/all-projects)
  writePage(path.join('projects', 'all-projects', 'index.html'), buildAllProjectsPage(site, projects));

  // 4. Individual CMS Project Pages (/project/{slug})
  projects.forEach((project, idx) => {
    const prev = idx > 0 ? projects[idx - 1] : null;
    const next = idx < projects.length - 1 ? projects[idx + 1] : null;
    writePage(
      path.join('project', project.slug, 'index.html'),
      buildProjectDetailPage(site, project, prev, next)
    );
  });

  console.log(`Built ${projects.length + 3} HTML pages into dist/ (${projects.length} CMS projects).`);
}

build();
