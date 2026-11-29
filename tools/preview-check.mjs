/* Reads the page the way a link-preview crawler does (raw HTML, no script) and checks the
   preview tags and the picture they point to.
   Usage: node tools/preview-check.mjs [live] [--ua <user agent>]
   Without `live` it reads the copy in this folder, served on a port of its own. The picture's
   address in the tags is then checked for its shape only, and the picture itself is read from
   this folder, because a new picture is not published yet. --ua asks the way a given crawler
   would. */

import { SITE, startServer } from './common.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const ua = opt('--ua');
const mode = args[0]?.startsWith('--') ? undefined : args[0];
if (mode && mode !== 'live') { console.error('usage: node tools/preview-check.mjs [live] [--ua <user agent>]'); process.exit(2); }
const live = mode === 'live';

const results = [];
const check = (name, pass, detail) => results.push({ name, pass: !!pass, detail });

let server;
try {
  if (!live) server = await startServer(8194);
  const pageUrl = live ? SITE : server.url;

  const res = await fetch(pageUrl, { headers: ua ? { 'user-agent': ua } : {}, redirect: 'follow' });
  const html = await res.text();
  check(`page answers 200 as HTML${ua ? ` to ${ua.split('/')[0]}` : ''}`, res.status === 200 && /text\/html/.test(res.headers.get('content-type') ?? ''), { status: res.status, type: res.headers.get('content-type') });

  const headEnd = html.search(/<\/head>/i);
  const head = html.slice(0, headEnd);
  const unescape = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const metas = [...head.matchAll(/<meta\b([^>]*)>/gi)].map(m => {
    const attrs = {};
    for (const a of m[1].matchAll(/([a-zA-Z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1].toLowerCase()] = unescape(a[2] ?? a[3]);
    return { attrs, at: m.index, end: m.index + m[0].length };
  });
  const byProp = p => metas.filter(m => m.attrs.property === p);
  const byName = n => metas.filter(m => m.attrs.name === n);
  const one = list => list.length === 1 ? list[0].attrs.content : undefined;

  const og = Object.fromEntries(['og:type', 'og:url', 'og:title', 'og:description', 'og:image', 'og:image:type', 'og:image:width', 'og:image:height', 'og:image:alt']
    .map(p => [p, one(byProp(p))]));
  const missing = Object.entries(og).filter(([, v]) => !v).map(([k]) => k);
  const dupes = [...new Set(metas.map(m => m.attrs.property).filter(Boolean))].filter(p => byProp(p).length > 1);
  check('every Open Graph tag is present once, with content', !missing.length && !dupes.length, { missing, dupes });
  check('og:type is website', og['og:type'] === 'website', og['og:type']);
  check('og:url is the site address', og['og:url'] === SITE, og['og:url']);
  check('og:title is the name, short enough to show whole', og['og:title'] === 'The Shape of American Work' && og['og:title'].length <= 60, og['og:title']);
  const description = one(byName('description'));
  check('one description serves search results and previews', description && description === og['og:description'] && description.length <= 200, { length: description?.length, description });
  check('twitter:card asks for the large picture', one(byName('twitter:card')) === 'summary_large_image', one(byName('twitter:card')));
  const alt = one(byName('twitter:image:alt'));
  check('the picture has a text description for both tag families', alt && alt === og['og:image:alt'] && alt.length <= 420, { length: alt?.length, alt });
  check('the page still has its title and viewport tags', /<title>The Shape of American Work · 2020–2026<\/title>/.test(head) && byName('viewport').length === 1, null);

  const lastEnd = Math.max(...metas.filter(m => (m.attrs.property ?? m.attrs.name ?? '').match(/^(og:|twitter:)/)).map(m => m.end));
  check('all preview tags are in the head, within the first 4 KB', headEnd > 0 && lastEnd < headEnd && Buffer.byteLength(html.slice(0, lastEnd)) < 4096, { lastTagEndsAtByte: Buffer.byteLength(html.slice(0, lastEnd)), pageBytes: Buffer.byteLength(html) });

  /* a stricter reader: the pattern pair Signal's Android app uses instead of an HTML parser */
  const naive = {};
  for (const m of head.matchAll(/<\s*meta[^>]*property\s*=\s*"\s*og:([^"]+)"[^>]*\/?\s*>/g)) {
    const c = m[0].match(/content\s*=\s*"([^"]*)"/);
    if (c) naive[m[1]] = unescape(c[1]);
  }
  check('a pattern-matching reader finds the same title, description and picture', naive.title === og['og:title'] && naive.description === og['og:description'] && naive.image === og['og:image'], naive);

  const image = og['og:image'] ?? '';
  check('og:image is a full https address under the site', image.startsWith(SITE) && /\.png$/.test(image), image);
  const imageUrl = live ? image : image.replace(SITE, server.url);
  const ir = await fetch(imageUrl, { headers: ua ? { 'user-agent': ua } : {} });
  const buf = Buffer.from(await ir.arrayBuffer());
  const isPng = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const w = isPng ? buf.readUInt32BE(16) : 0, h = isPng ? buf.readUInt32BE(20) : 0;
  check(`the picture loads as a PNG (${live ? 'published' : 'from this folder'})`, ir.status === 200 && ir.headers.get('content-type') === 'image/png' && isPng, { url: imageUrl, status: ir.status, type: ir.headers.get('content-type') });
  check('its size matches the tags: 1200x630', w === +og['og:image:width'] && h === +og['og:image:height'] && w === 1200 && h === 630 && og['og:image:type'] === 'image/png', { w, h });
  check('it is under 300 KB (the strictest limit reported, WhatsApp; the official one is 600 KB)', buf.length < 300 * 1024, { bytes: buf.length });
  check('it is at least 300px wide and no wider than 4:1 (WhatsApp), close to 1.91:1 (Facebook, LinkedIn, X)', w >= 300 && w / h <= 4 && Math.abs(w / h - 1.91) < 0.02, { ratio: +(w / h).toFixed(3) });
} catch (err) {
  check('the preview check completed', false, err.message);
} finally {
  server?.stop();
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass || r.detail == null ? '' : '\n      ' + JSON.stringify(r.detail).slice(0, 900)}`);
  console.log(`\n${results.filter(r => r.pass).length} passed, ${results.filter(r => !r.pass).length} failed`);
  process.exitCode = results.some(r => !r.pass) ? 1 : 0;      // not process.exit(): it trips a libuv assertion after fetch on Windows
}
