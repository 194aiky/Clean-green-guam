#!/usr/bin/env node
/**
 * Clean Green Guam static site build.
 *
 * What it does
 *  1. Bundles and minifies CSS and JS with esbuild (content-hashed filenames).
 *  2. Renders every page in src/pages with shared partials, so the nav, footer and
 *     spec tables are plain HTML in the output (good for crawlers, works without JS).
 *  3. Generates sitemap.xml, robots.txt, 404.html and a _headers file.
 *  4. Prints a list of items the owner still has to confirm.
 *
 * Template syntax (strict: unknown tokens fail the build)
 *   {{> partial-name}}        include src/partials/partial-name.html
 *   {{site.phone}}            value from site.config.json
 *   {{page.title}}            value for the current page from src/data/pages.json
 *   {{block:name arg}}        generated HTML block, see `blocks` below
 *   <!-- CONFIRM: text -->    owner must confirm before go-live; stripped from output
 *
 * Environment overrides: SITE_URL, FORM_ENDPOINT, INDEXABLE=false (for staging).
 */
import {
  readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync, readdirSync, statSync
} from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');

const readText = (p) => readFileSync(join(ROOT, p), 'utf8');
const readJSON = (p) => JSON.parse(readText(p));
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ------------------------------------------------------------------ config */
const site = readJSON('site.config.json');
if (process.env.FORM_ENDPOINT) site.formEndpoint = process.env.FORM_ENDPOINT;
if (process.env.SITE_URL) site.domain = process.env.SITE_URL.replace(/\/$/, '');
if (process.env.INDEXABLE) site.indexable = process.env.INDEXABLE !== 'false';
site.addressLine = `${site.street}, ${site.unit}, ${site.city}, ${site.region} ${site.postal}`;
site.mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(site.addressLine)}`;
site.year = String(new Date().getFullYear());
site.endpointOrigin = site.formEndpoint ? new URL(site.formEndpoint, site.domain).origin : '';

const pages = readJSON('src/data/pages.json');
const nav = readJSON('src/data/nav.json');
const models = readJSON('src/data/models.json');
const nsf = readJSON('src/data/nsf.json');
const timeline = readJSON('src/data/timeline.json');
const resources = readJSON('src/data/resources.json');
const photoList = readJSON('src/data/photos.json').photos;
const photoManifest = existsSync(join(SRC, 'data/photos.generated.json'))
  ? readJSON('src/data/photos.generated.json')
  : {};

const confirms = []; // things the owner must confirm, printed at the end
const warnings = [];

/* ---------------------------------------------------------- asset bundling */
async function bundleAssets() {
  const assets = {};
  const css = await esbuild({
    absWorkingDir: ROOT,
    entryPoints: { main: 'src/css/main.css' },
    bundle: true,
    minify: true,
    outdir: 'dist/assets/css',
    entryNames: '[name]-[hash]',
    external: ['/assets/*'],
    metafile: true,
    logLevel: 'warning',
    target: ['chrome100', 'safari15', 'firefox100']
  });
  for (const out of Object.keys(css.metafile.outputs)) {
    if (out.endsWith('.css')) assets.css = '/' + out.replace(/^dist\//, '');
  }

  const js = await esbuild({
    absWorkingDir: ROOT,
    entryPoints: { main: 'src/js/main.js', form: 'src/js/form.js' },
    bundle: true,
    minify: true,
    format: 'iife',
    outdir: 'dist/assets/js',
    entryNames: '[name]-[hash]',
    metafile: true,
    logLevel: 'warning',
    target: ['es2020']
  });
  for (const out of Object.keys(js.metafile.outputs)) {
    const name = basename(out).split('-')[0];
    assets[name] = '/' + out.replace(/^dist\//, '');
  }
  return assets;
}

/* ------------------------------------------------------------------ blocks */
const isCurrent = (ctx, path) => ctx.page.path === path;

function navList(items, ctx, cls) {
  return (
    `<ul class="${cls}">` +
    items
      .map(
        (i) =>
          `<li><a href="${i.path}"${isCurrent(ctx, i.path) ? ' aria-current="page"' : ''}>${esc(i.label)}</a></li>`
      )
      .join('') +
    '</ul>'
  );
}

function specTable(key) {
  const s = models[key];
  const cols = s.models.length + 1;
  const head = `<tr><th scope="col">Model</th>${s.models.map((m) => `<th scope="col">${esc(m)}</th>`).join('')}</tr>`;
  const body = s.groups
    .map((g) => {
      const title = g.title
        ? `<tr class="spec__group"><th scope="rowgroup" colspan="${cols}">${esc(g.title)}</th></tr>`
        : '';
      const rows = g.rows
        .map(([label, vals]) => {
          if (vals.length !== s.models.length) {
            throw new Error(`models.json: row "${label}" in ${key} has ${vals.length} values for ${s.models.length} models`);
          }
          return `<tr><th scope="row">${esc(label)}</th>${vals.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`;
        })
        .join('');
      return title + rows;
    })
    .join('');
  return `<div class="table-scroll" role="region" aria-labelledby="${key}-spec-title" tabindex="0">
<table class="spec spec--${key}">
<caption class="visually-hidden" id="${key}-spec-caption">${esc(s.title)} design specifications by model</caption>
<thead>${head}</thead>
<tbody>${body}</tbody>
</table>
</div>
<p class="note">${esc(s.effluent)} ${esc(s.footnote)}</p>`;
}

function nsfTables() {
  return nsf.tests
    .map((t) => {
      const hasRemoval = false;
      const rows = t.rows
        .map(([p, a, b]) => `<tr><th scope="row">${esc(p)}</th><td>${esc(a)}</td><td>${esc(b)}</td></tr>`)
        .join('');
      return `<div class="nsf" id="nsf-${t.id}">
<h3 class="nsf__title" id="nsf-${t.id}-title">${esc(t.title)}</h3>
<p class="nsf__meta">${esc(t.standard)}. ${esc(t.subtitle)} Test conditions: ${esc(t.conditions)}.</p>
<div class="table-scroll" role="region" aria-labelledby="nsf-${t.id}-title" tabindex="0">
<table class="data">
<thead><tr><th scope="col">Parameter</th><th scope="col">Influent average (mg/L)</th><th scope="col">Effluent average (mg/L)</th></tr></thead>
<tbody>${rows}</tbody>
</table>
</div>
<ul class="note-list">${t.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
</div>`;
    })
    .join('\n');
}

function fileSize(file) {
  const p = join(SRC, 'assets/pdf', file);
  if (!existsSync(p)) throw new Error(`Missing PDF: ${file}`);
  const kb = statSync(p).size / 1024;
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`;
}

function resourceList(mode) {
  const items = mode === 'short' ? resources.filter((r) => ['design-spec', 'nsf', 'tech-spec'].includes(r.id)) : resources;
  return (
    '<ul class="files">' +
    items
      .map(
        (r) => `<li class="files__item">
<div class="files__main">
<h3 class="files__title">${esc(r.title)}</h3>
<p class="files__desc">${esc(r.description)}</p>
</div>
<p class="files__actions">
<a class="textlink" href="${r.readPath}">Read online</a>
<a class="btn btn--ghost btn--small" href="/assets/pdf/${r.file}" download>Download PDF <span class="files__size">(${esc(r.pages)}, ${fileSize(r.file)})</span></a>
</p>
</li>`
      )
      .join('') +
    '</ul>'
  );
}

function timelineBlock(mode) {
  const rows = timeline.filter((t) => (mode === 'law' ? /^Public Law/.test(t.title) : mode === 'history' ? !/^Public Law/.test(t.title) : true));
  return (
    '<ol class="timeline">' +
    rows
      .map(
        (t) => `<li class="timeline__item">
<p class="timeline__date">${esc(t.date)}</p>
<div class="timeline__body"><h3 class="timeline__title">${esc(t.title)}</h3><p>${esc(t.text)}</p></div>
</li>`
      )
      .join('') +
    '</ol>'
  );
}

function breadcrumb(ctx) {
  if (ctx.page.path === '/') return '';
  return `<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">${esc(ctx.page.crumb)}</li></ol></nav>`;
}

function gallery(group) {
  const items = photoList.filter((p) => p.group === group);
  const ready = items.filter((p) => photoManifest[p.id]);
  for (const p of items) {
    if (!photoManifest[p.id]) {
      warnings.push(`Photo "${p.id}" (${p.sourceName}) has no processed image yet, so it is skipped.`);
    } else if (!p.alt) {
      warnings.push(`Photo "${p.id}" is processed but has no alt text in photos.json.`);
    }
  }
  if (!ready.length) return '';
  const figs = ready
    .map((p) => {
      const m = photoManifest[p.id];
      const set = (fmt) => m.widths.map((w) => `/assets/img/photos/${p.id}-${w}.${fmt} ${w}w`).join(', ');
      const fallbackW = m.widths.includes(800) ? 800 : m.widths[m.widths.length - 1];
      const sizes = '(min-width: 62rem) 33vw, (min-width: 40rem) 50vw, 100vw';
      return `<li><figure class="gallery__fig"><picture>
<source type="image/avif" srcset="${set('avif')}" sizes="${sizes}">
<source type="image/webp" srcset="${set('webp')}" sizes="${sizes}">
<img src="/assets/img/photos/${p.id}-${fallbackW}.jpg" width="${m.w}" height="${m.h}" alt="${esc(p.alt)}" loading="lazy" decoding="async">
</picture>${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}</figure></li>`;
    })
    .join('');
  return `<ul class="gallery">${figs}</ul>`;
}

function jsonld(ctx) {
  const d = site.domain;
  const out = [];
  const graph = [];
  const wanted = ctx.page.jsonld || [];
  if (wanted.includes('business')) {
    graph.push({
      '@type': 'LocalBusiness',
      '@id': `${d}/#business`,
      name: site.name,
      alternateName: [site.shortName, site.abbr],
      url: `${d}/`,
      logo: `${d}/assets/img/logo.png`,
      image: `${d}/assets/img/og-image.jpg`,
      description: pages[0].description,
      slogan: site.tagline,
      telephone: site.officeTel,
      email: site.email,
      address: {
        '@type': 'PostalAddress',
        streetAddress: `${site.street}, ${site.unit}`,
        addressLocality: site.city,
        addressRegion: site.region,
        postalCode: site.postal,
        addressCountry: site.country
      },
      areaServed: [
        { '@type': 'AdministrativeArea', name: 'Guam' },
        { '@type': 'Place', name: 'Micronesia' }
      ],
      knowsAbout: ['Onsite wastewater treatment systems', 'Johkasou', 'FujiClean', 'Septic tank replacement'],
      contactPoint: [
        { '@type': 'ContactPoint', contactType: 'customer service', telephone: site.officeTel, email: site.email, areaServed: 'GU' },
        { '@type': 'ContactPoint', contactType: 'customer service', telephone: site.phoneTel, email: site.email, areaServed: 'GU' }
      ]
    });
  }
  if (wanted.includes('website')) {
    graph.push({
      '@type': 'WebSite',
      '@id': `${d}/#website`,
      url: `${d}/`,
      name: site.shortName,
      publisher: { '@id': `${d}/#business` }
    });
  }
  if (wanted.includes('breadcrumb') && ctx.page.path !== '/') {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${d}/` },
        { '@type': 'ListItem', position: 2, name: ctx.page.crumb, item: `${d}${ctx.page.path}` }
      ]
    });
  }
  if (!graph.length) return '';
  out.push(`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })}</script>`);
  return out.join('\n');
}

const blocks = {
  'nav-primary': (_a, ctx) => navList(nav.primary, ctx, 'nav__list'),
  'nav-footer-explore': (_a, ctx) => navList(nav.footerExplore, ctx, 'footer__list'),
  'nav-footer-company': (_a, ctx) => navList(nav.footerCompany, ctx, 'footer__list'),
  breadcrumb: (_a, ctx) => breadcrumb(ctx),
  'spec-table': (a) => specTable(a),
  'nsf-tables': () => nsfTables(),
  resources: (a) => resourceList(a),
  timeline: (a) => timelineBlock(a),
  'spec-title': (a) => `${esc(models[a].title)} <span class="note">${esc(models[a].subtitle)}</span>`,
  gallery: (a) => gallery(a),
  jsonld: (_a, ctx) => jsonld(ctx)
};

/* ---------------------------------------------------------------- template */
function get(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function renderTemplate(str, ctx, depth = 0) {
  if (depth > 6) throw new Error('Partial include depth exceeded');
  str = str.replace(/\{\{>\s*([\w/-]+)\s*\}\}/g, (_, name) =>
    renderTemplate(readText(`src/partials/${name}.html`), ctx, depth + 1)
  );
  str = str.replace(/\{\{block:([\w-]+)(?:\s+([^}]*))?\}\}/g, (_, name, arg) => {
    if (!blocks[name]) throw new Error(`Unknown block "${name}" on ${ctx.page.path}`);
    return blocks[name](arg ? arg.trim() : '', ctx);
  });
  str = str.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path) => {
    const v = get(ctx, path);
    if (v === undefined) throw new Error(`Unknown token {{${path}}} on ${ctx.page.path}`);
    return String(v);
  });
  return str;
}

function collectConfirms(file, text) {
  for (const m of text.matchAll(/<!--\s*CONFIRM:\s*([\s\S]*?)-->/g)) {
    confirms.push(`${file}: ${m[1].trim()}`);
  }
}

const stripComments = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/\n{3,}/g, '\n\n');

/* ------------------------------------------------------------------- build */
async function main() {
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });

  const asset = await bundleAssets();
  cpSync(join(SRC, 'assets'), join(DIST, 'assets'), { recursive: true });

  const allPages = [
    ...pages,
    {
      slug: '404', file: '404.html', path: '/404.html', output: '404.html', noindex: true,
      title: 'Page not found | Clean Green Guam',
      description: 'The page you are looking for is not here. Try the home page or request a quote.',
      crumb: 'Page not found', jsonld: [], scripts: []
    }
  ];

  const layout = readText('src/partials/layout.html');
  collectConfirms('layout.html', layout);

  for (const p of allPages) {
    const page = {
      ...p,
      titleEsc: esc(p.title),
      descEsc: esc(p.description),
      canonical: `${site.domain}${p.path}`,
      ogImage: `${site.domain}/assets/img/og-image.jpg`,
      robots: !site.indexable || p.noindex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large',
      scriptTags: (p.scripts || []).map((s) => `<script src="${asset[s]}" defer></script>`).join('\n')
    };
    const ctx = { site, page, asset };

    const pageSrc = readText(`src/pages/${p.file}`);
    collectConfirms(p.file, pageSrc);
    const content = renderTemplate(pageSrc, ctx);
    const MARK = '@@CONTENT@@';
    let html = renderTemplate(layout.replace('{{content}}', MARK), ctx).replace(MARK, () => content);
    html = stripComments(html);

    const outPath = p.output ? join(DIST, p.output) : join(DIST, p.path, 'index.html');
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, html);
  }

  /* sitemap + robots */
  const today = new Date().toISOString().slice(0, 10);
  const urls = allPages
    .filter((p) => !p.noindex)
    .map((p) => `  <url>\n    <loc>${site.domain}${p.path}</loc>\n    <lastmod>${today}</lastmod>\n  </url>`)
    .join('\n');
  writeFileSync(
    join(DIST, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
  );
  writeFileSync(
    join(DIST, 'robots.txt'),
    site.indexable
      ? `User-agent: *\nAllow: /\n\nSitemap: ${site.domain}/sitemap.xml\n`
      : `User-agent: *\nDisallow: /\n`
  );

  /* hosting headers (Netlify / Cloudflare Pages format; translate for Apache or nginx) */
  const connect = ["'self'", site.endpointOrigin].filter(Boolean).join(' ');
  writeFileSync(
    join(DIST, '_headers'),
    `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; font-src 'self'; connect-src ${connect}; form-action 'self'; frame-ancestors 'none'; base-uri 'self'
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/*.html
  Cache-Control: public, max-age=0, must-revalidate
`
  );

  /* old Squarespace URLs -> new pages (Netlify / Cloudflare Pages format) */
  writeFileSync(
    join(DIST, '_redirects'),
    `/example  /water-saving-tips/  301\n/product  /fujiclean-systems/  301\n`
  );

  /* owner confirmations */
  models._confirm.forEach((c) => confirms.push(`models.json: ${c}`));
  if (!site.formEndpoint) confirms.push('site.config.json: formEndpoint is empty. The form runs in demo mode on localhost and shows a failure state in production.');

  console.log(`\nBuilt ${allPages.length} pages to dist/`);
  if (warnings.length) {
    console.log(`\nWarnings (${warnings.length})`);
    [...new Set(warnings)].forEach((w) => console.log('  - ' + w));
  }
  if (confirms.length) {
    console.log(`\nOwner must confirm before go-live (${confirms.length})`);
    confirms.forEach((c) => console.log('  - ' + c));
  }
}

main().catch((e) => {
  console.error('\nBuild failed:', e.message);
  process.exit(1);
});
