import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DOCS, modules, stampHash, stampedHtml } from '../scripts/stamp.mjs';

test('the page carries the stamp of its current files (else: npm run stamp)', () => {
  const html = readFileSync(join(DOCS, 'index.html'), 'utf8');
  const v = stampHash();
  assert.ok(html.includes(`href="style.css?v=${v}"`), 'style.css is not stamped with the current hash: run npm run stamp');
  assert.ok(html.includes(`src="js/app.js?v=${v}"`), 'js/app.js is not stamped with the current hash: run npm run stamp');
  assert.equal(html, stampedHtml(html, v, modules()), 'the import map is not up to date: run npm run stamp');
});

test('stamping twice changes nothing, and every module is in the import map', () => {
  const html = '<link rel="stylesheet" href="style.css">\n  <script type="module" src="js/app.js"></script>\n';
  const once = stampedHtml(html, 'abc', ['a.js', 'b.js']);
  assert.equal(stampedHtml(once, 'abc', ['a.js', 'b.js']), once);
  const map = JSON.parse(once.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(map.imports, { './js/a.js': './js/a.js?v=abc', './js/b.js': './js/b.js?v=abc' });
  const again = stampedHtml(once, 'def', ['a.js']);
  assert.ok(again.includes('style.css?v=def') && again.includes('js/app.js?v=def') && !again.includes('b.js'));
});
