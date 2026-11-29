/* Retakes the README screenshots: the atlas's opening view at 1440x770, in the light and the
   dark theme, with headless Chrome.
   Usage: node tools/screenshots.mjs [light png] [dark png]
   Without arguments it writes docs/screenshot.png and docs/screenshot-dark.png.
   Subpixel (LCD) text stays on, because that is how the committed pictures were taken. On the
   machine that took them this script reproduces both byte for byte (tools/png-diff.mjs
   compares two pictures); another machine or Chrome version draws text slightly differently. */

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectDir, sleep, startServer } from './common.mjs';
import { launchChrome } from './chrome-harness.mjs';

const paths = process.argv.slice(2);
if (paths.length !== 0 && paths.length !== 2) { console.error('usage: node tools/screenshots.mjs [light png] [dark png]'); process.exit(2); }
const [lightPng = join(projectDir, 'docs/screenshot.png'), darkPng = join(projectDir, 'docs/screenshot-dark.png')] = paths;
const W = 1440, H = 770;

let server, chrome, code = 0;
try {
  server = await startServer(8195);
  chrome = await launchChrome({ port: 9379, profile: 'chrome-profile-shots', width: W, height: H, flags: ['--hide-scrollbars', '--force-device-scale-factor=1'] });
  const { send, evaluate: ev, errors } = chrome;
  const { product } = await send('Browser.getVersion');
  console.log(product);

  for (const [theme, file] of [['light', lightPng], ['dark', darkPng]]) {
    const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('atlas-theme', '${theme}'); } catch (e) {}` });
    await send('Page.navigate', { url: server.url });
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      ready = await ev(`return !!(window.__app && window.__app.store.get().geoReady);`).catch(() => false);
      if (!ready) await sleep(250);
    }
    if (!ready) throw new Error(`the ${theme} page never became ready. Errors: ${JSON.stringify(errors)}`);
    await ev(`await document.fonts.ready; return true;`);
    await sleep(1800);                                   // entrance transitions settle
    const info = await ev(`
      const s = window.__app.store.get(), d = window.__app.data;
      return {
        theme: document.documentElement.dataset.theme, hash: location.hash,
        kicker: document.querySelector('.kicker').textContent, sub: document.querySelector('.sub').textContent.slice(-40),
        period: document.querySelector('#periodLabel').textContent, months: d.periods.length,
        metric: s.metricId, selected: s.selected ?? null, playing: !!s.playing,
        scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight], view: [innerWidth, innerHeight],
        fonts: [document.fonts.check('700 30px Fraunces'), document.fonts.check('400 14px Inter')],
      };`);
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 }, captureBeyondViewport: false });
    const buf = Buffer.from(data, 'base64');
    await writeFile(file, buf);
    console.log(`${theme}: ${file}: ${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}, ${buf.length} bytes`);
    console.log('  ' + JSON.stringify(info));
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
  console.log('errors:', JSON.stringify(errors));
  if (errors.length) code = 1;
} catch (err) {
  console.log('FAILED:', err.message);
  code = 1;
} finally {
  await chrome?.close();
  server?.stop();
  process.exitCode = code;
}
