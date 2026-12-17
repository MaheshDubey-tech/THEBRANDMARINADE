# The Brand Marinade website

Responsive marketing site for The Brand Marinade. The project pages are clearly marked as illustrative concepts until approved client work is supplied. Project photography remains blank until the final images are supplied.

The site is a static, self-contained HTML/CSS frontend served by an Express 5 application. Keeping this frontend avoids a costly framework rewrite while Express provides the backend routes for enquiry handling, provider delivery and analytics. `libphonenumber-js` supplies international phone validation and country calling-code options.

## Build and preview

```sh
npm run build
npm run dev
```

The build writes the static frontend to `dist/`. Run `npm run dev` and open `http://127.0.0.1:4321/` to browse the site and its local backend. `npm start` runs the same server.

## Vercel deployment

The repository includes `vercel.json` and a root Express entrypoint. Vercel builds the generated pages and serves the site plus API routes from the Express function; `dist/` is included in that function bundle. Keep the Vercel project Root Directory set to the repository root. Pushes to the connected production branch trigger a new deployment. Add the Resend and WhatsApp secrets from `.env.example` in Vercel Project Settings → Environment Variables to enable those delivery providers. Vercel's writable `/tmp` directory is temporary, so it is not durable enquiry storage; configure a persistent database before relying on server-side enquiry retention in production.

## Enquiries and privacy controls

- The enquiry form collects name, phone, email, business name, selected service, business details and a message; a website is optional. Visitors choose a country/region calling code. The server parses and validates the number using libphonenumber-js and stores it in E.164 format. It does not collect or store an ID. Consent is required to use the details to respond.
- The server checks same-origin requests, content type, allowed fields, input lengths, phone/email/URL formats, consent, a honeypot field, body size and per-address rate limits.
- Enquiries are stored in `.private-data/enquiries.jsonl`, outside `dist/`, with restrictive file permissions where supported. The application removes entries older than 90 days at startup and before each new enquiry. This folder is ignored by Git.
- Email delivery uses the Resend HTTP API. Set `RESEND_API_KEY` and `ENQUIRY_FROM_EMAIL`; verify that sender address/domain with Resend. Messages go to `ENQUIRY_TO_EMAIL`, which defaults to `hello@thebrandmarinade.com`.
- WhatsApp delivery uses the WhatsApp Business Cloud API. Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_TEMPLATE_NAME`; create and approve a utility template whose body contains one text variable (`{{1}}`). `WHATSAPP_NOTIFY_TO` defaults to `919820236928` (+91 98202 36928). The site also has direct WhatsApp, call and email buttons. If the API is not configured or delivery fails, the form reports that and offers a prefilled WhatsApp follow-up instead of claiming delivery.
- Copy `.env.example` to `.env`, fill in provider settings, then load the file into the shell before starting the server: `set -a && source .env && set +a && npm start`. `.env` is ignored by Git; never commit provider tokens.
- The local backend saves an enquiry before trying external delivery, so a provider outage does not discard it. A `201` response includes separate `email` / `whatsapp` delivery states (`sent`, `failed` or `not_configured`).
- Analytics is optional and off until a visitor allows it. The first-party backend stores only daily counts by page category in memory; counts reset when the server restarts. To read the summary, set `ANALYTICS_ADMIN_TOKEN` before starting and send it as a Bearer token to `/api/analytics/summary`.
- The cookie choice is stored in browser local storage. Google Fonts is a third-party font request; there are no analytics vendors, advertising pixels, social feeds, maps or video embeds in the current site.
- The policy pages describe this implementation. When provider delivery is enabled, Resend and Meta process the enquiry details to deliver email and WhatsApp notifications. Review the policies against the studio's actual hosting, provider settings and legal obligations before publishing.
- The local server binds to `127.0.0.1` by default. Production should run behind HTTPS and a maintained reverse proxy, set `PUBLIC_ORIGIN=https://your-domain`, and set `TRUST_PROXY_HOPS` to the exact proxy-hop count (never trust all forwarded headers). Use protected persistent enquiry storage with equivalent security headers.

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
