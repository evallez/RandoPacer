// Stamps the planner's style sheet and modules with a hash of their content (style.css?v=…, an
// import map for js/*.js), so a browser never mixes a new page with old files kept in its cache.
// Run it after any change to docs/style.css or docs/js/: npm run stamp
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

export const DOCS = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs');

/** The page's modules, by file name. */
export function modules(docs = DOCS) {
  return readdirSync(join(docs, 'js')).filter(f => f.endsWith('.js')).sort();
}

/** Short hash of the style sheet and every module. */
export function stampHash(docs = DOCS) {
  const h = createHash('sha256');
  for (const f of ['style.css', ...modules(docs).map(m => `js/${m}`)]) {
    h.update(`${f}\0`);
    h.update(readFileSync(join(docs, f)));
    h.update('\0');
  }
  return h.digest('hex').slice(0, 10);
}

const MAP_RE = /[ \t]*<script type="importmap">[\s\S]*?<\/script>\n/;
const APP_RE = /([ \t]*)<script type="module" src="js\/app\.js(?:\?v=[^"]*)?"><\/script>/;

/** The page with every stamp set to v. */
export function stampedHtml(html, v, mods) {
  const imports = Object.fromEntries(mods.map(m => [`./js/${m}`, `./js/${m}?v=${v}`]));
  const json = JSON.stringify({ imports }, null, 2).replace(/\n/g, '\n  ');
  if (!APP_RE.test(html)) throw new Error('index.html: no <script type="module" src="js/app.js"> found');
  return html
    .replace(/href="style\.css(?:\?v=[^"]*)?"/, `href="style.css?v=${v}"`)
    .replace(MAP_RE, '')
    .replace(APP_RE, (_, pad) => `${pad}<script type="importmap">\n  ${json}\n  </script>\n${pad}<script type="module" src="js/app.js?v=${v}"></script>`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = join(DOCS, 'index.html');
  const v = stampHash();
  const before = readFileSync(file, 'utf8');
  const after = stampedHtml(before, v, modules());
  if (after !== before) writeFileSync(file, after);
  console.log(after === before ? `docs/index.html already stamped (v=${v})` : `docs/index.html stamped (v=${v})`);
}
