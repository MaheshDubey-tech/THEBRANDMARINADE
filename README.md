# The Brand Marinade website

Responsive marketing site for The Brand Marinade. The HTML pages are generated from the project collection and site settings; project photography is intentionally left blank until the final images are supplied.

## Build and preview

```sh
npm run build
npm run dev
```

The build writes a deployable static site to `dist/`. Run the preview command and open `http://127.0.0.1:4321/` to browse it locally.

## Frontend files

- `dist/index.html` — home page
- `dist/projects/index.html` — ten-project archive and studio deck section
- `dist/projects/all-projects/index.html` — complete project archive
- `dist/project/<slug>/index.html` — generated project detail pages
- `src/styles/main.css` and `src/styles/tokens.css` — responsive styles and brand tokens
- `src/scripts/main.js` — navigation, form validation, active section state, and hero scroll behavior
- `scripts/build.mjs` — HTML templates and static site generator
- `content/site.json` — studio details, navigation, logo, and future shared image paths
- `content/projects/*.md` — project content and future featured image paths

To add photography later, set the shared image paths in `content/site.json` and each project's `featuredImage` field in its Markdown file, then run `npm run build`.
