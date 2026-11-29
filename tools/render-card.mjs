/* Retakes the link-preview picture: docs/link-preview.html at exactly 1200x630 with headless
   Chrome. It also prints the card's layout measurements, so text that no longer fits shows up
   as numbers.
   Usage: node tools/render-card.mjs [out png] [thumbnail png]
   Without arguments it writes docs/link-preview.png. The thumbnail is the same picture at 42%,
   about the size a chat app shows it. Text is drawn without subpixel (LCD) rendering, as in
   the committed picture. */

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectDir, sleep, startServer } from './common.mjs';
import { launchChrome } from './chrome-harness.mjs';

const [outPng = join(projectDir, 'docs/link-preview.png'), thumbPng] = process.argv.slice(2);

let server, chrome, code = 0;
try {
  server = await startServer(8196);
  chrome = await launchChrome({ port: 9378, profile: 'chrome-profile-card', width: 1200, height: 630,
    flags: ['--hide-scrollbars', '--disable-lcd-text', '--force-device-scale-factor=1'] });
  const { send, evaluate: ev, errors } = chrome;

  await send('Page.navigate', { url: `${server.url}docs/link-preview.html` });
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) { ready = await ev(`return document.documentElement.dataset.ready === 'true';`).catch(() => false); if (!ready) await sleep(250); }
  if (!ready) throw new Error('the page never reported ready. Errors: ' + JSON.stringify(errors));
  await sleep(300);

  const m = await ev(`
    const box = sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
    const title = document.querySelector('.lp-title'), col = title.parentElement;
    /* widest single line of the title, measured on its text nodes (the block itself is as wide as its column) */
    const ink = { width: Math.max(...[...title.childNodes].filter(n => n.nodeType === 3).map(n => { const r = document.createRange(); r.selectNode(n); return r.getBoundingClientRect().width; })) };
    const subRange = document.createRange(); subRange.selectNodeContents(document.querySelector('.lp-sub'));
    const subLines = [...new Set([...subRange.getClientRects()].map(r => Math.round(r.top)))].length;
    return {
      viewport: [innerWidth, innerHeight], dpr: devicePixelRatio,
      scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      column: box('.lp > div'), titleInkWidth: +ink.width.toFixed(1), subLines, titleBox: box('.lp-title'), sub: box('.lp-sub'), kicker: box('.lp-kicker'),
      mapCard: box('.lp-map'), map: box('#lpMap'), legend: box('.lp-legend'),
      states: document.querySelectorAll('#lpMap path').length - 1,
      fills: [...new Set([...document.querySelectorAll('#lpMap path')].map(p => p.getAttribute('fill')))].length,
      badFills: [...document.querySelectorAll('#lpMap path')].filter(p => /url|null|undefined/.test(String(p.getAttribute('fill')))).length,
      caption: document.querySelector('#lpCaption').textContent, low: document.querySelector('#lpLow').textContent, high: document.querySelector('#lpHigh').textContent,
      fonts: { title: getComputedStyle(title).fontFamily, fraunces: document.fonts.check('700 58px Fraunces'), inter: document.fonts.check('400 23px Inter'),
               loaded: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family + ' ' + f.weight).filter((v, i, a) => a.indexOf(v) === i) },
    };`);
  console.log(JSON.stringify(m, null, 1));
  console.log('errors:', JSON.stringify(errors));

  const shot = async (file, scale) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1200, height: 630, scale }, captureBeyondViewport: false });
    const buf = Buffer.from(data, 'base64');
    await writeFile(file, buf);
    console.log(`${file}: ${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}, ${buf.length} bytes`);
  };
  await shot(outPng, 1);
  if (thumbPng) await shot(thumbPng, 0.42);
  if (errors.length) code = 1;
} catch (err) {
  console.log('FAILED:', err.message);
  code = 1;
} finally {
  await chrome?.close();
  server?.stop();
  process.exitCode = code;
}
