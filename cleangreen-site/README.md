# Clean Green Guam website

Static, multi-page marketing site built by Scalority. Front end only.

## Setup
```
npm install
npm run images   # processes source-images/ into src/assets/img/photos (run when photos change)
npm run dev      # build and serve at http://localhost:4173
npm run build    # outputs dist/
```
Deploy the contents of `dist/` to any static host (Netlify or Cloudflare Pages read `_headers` and `_redirects`; translate them for Apache or nginx).

## Structure
- `site.config.json`: name, contact details, domain, form endpoint.
- `src/pages/`: page content. `src/data/pages.json`: titles, descriptions, URLs.
- `src/partials/`: header, footer, hero schematic, install diagram.
- `src/data/`: models, NSF results, timeline, resources, photos (alt text and captions).
- `src/css/`, `src/js/`: styles and scripts, bundled with content hashes.
- `scripts/build.mjs`: generator. Also writes sitemap.xml, robots.txt, 404.html, _headers, _redirects and LocalBusiness JSON-LD.
- `docs/`: assumptions, PDF handling, go-live checklist.
- Build output lists every `<!-- CONFIRM -->` item still open.

## Form contract (for Sedo)
Set `formEndpoint` in `site.config.json`, then rebuild. The form sends one JSON POST. Full field list, success and error handling and the honeypot rule are documented at the top of `src/js/form.js`. The server must also validate, rate-limit and reject any request where `website` is non-empty.
