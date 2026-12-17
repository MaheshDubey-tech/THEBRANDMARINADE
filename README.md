# The Brand Marinade website

Responsive marketing site for The Brand Marinade. The project pages are clearly marked as illustrative concepts until approved client work is supplied. Project photography remains blank until the final images are supplied.

## Build and preview

```sh
npm run build
npm run dev
```

The build writes the static frontend to `dist/`. Run `npm run dev` and open `http://127.0.0.1:4321/` to browse the site and its local backend. `npm start` runs the same server.

## Enquiries and privacy controls

- The contact form accepts only name, email, message and required reply consent. The server checks origin, content type, field lengths, request size and a per-address rate limit.
- Enquiries are stored in `.private-data/enquiries.jsonl`, outside `dist/`, with restrictive file permissions where supported. The application removes entries older than 90 days at startup and before each new enquiry. This folder is ignored by Git.
- The local backend saves enquiries but does not send email. Check the private data file to retrieve messages. Configure a mail provider before production if staff need notifications.
- Analytics is optional and off until a visitor allows it. The first-party backend stores only daily counts by page category in memory; counts reset when the server restarts. To read the summary, set `ANALYTICS_ADMIN_TOKEN` before starting and send it as a Bearer token to `/api/analytics/summary`.
- The cookie choice is stored in browser local storage. Google Fonts is a third-party font request; there are no analytics vendors, advertising pixels, social feeds, maps or video embeds in the current site.
- The policy pages describe this implementation. Review them against the studio's actual hosting, data practices and legal obligations before publishing.
- The local server binds to `127.0.0.1` by default. Production should run behind HTTPS and a maintained reverse proxy, set `PUBLIC_ORIGIN=https://your-domain`, and use protected persistent enquiry storage with equivalent security headers.

## Frontend files

- `dist/index.html` — home page
- `dist/projects/index.html` — illustrative concept archive with service filters
- `dist/projects/all-projects/index.html` — complete project archive
- `dist/privacy-policy/index.html`, `dist/terms-and-conditions/index.html`, `dist/cookie-policy/index.html` — privacy and policy pages
- `dist/project/<slug>/index.html` — generated project detail pages
- `src/styles/main.css` and `src/styles/tokens.css` — responsive styles and brand tokens
- `src/scripts/main.js` — navigation, accessible service filters, consent controls, analytics opt-in, and enquiry form validation
- `scripts/build.mjs` — HTML templates and static site generator
- `scripts/dev.mjs` — local static server, enquiry backend, analytics endpoint, and security headers
- `content/site.json` — studio details, navigation, logo, and future shared image paths
- `content/projects/*.md` — project content and future featured image paths

To add photography later, set the shared image paths in `content/site.json` and each project's `featuredImage` field in its Markdown file, then run `npm run build`.
