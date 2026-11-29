/* Chrome check with real mouse and keyboard input. The map must show the colours of the month
   and metric on show, however quickly one change follows another (a metric change fades over
   420 ms; a month change is immediate), and playback must start, pause and leave the map on
   the paused month.
   Usage: node tools/chrome-check.mjs          the copy in this folder
          node tools/chrome-check.mjs live     the published site */

import { SITE, sleep, startServer, versionTag } from './common.mjs';
import { launchChrome } from './chrome-harness.mjs';

const mode = process.argv[2];
if (mode && mode !== 'live') { console.error('usage: node tools/chrome-check.mjs [live]'); process.exit(2); }
const live = mode === 'live';

const results = [];
const check = (name, pass, detail) => results.push({ name, pass: !!pass, detail });
let server, chrome;
try {
  if (!live) server = await startServer(8197);
  const base = live ? `${SITE}?r=chk${Date.now() % 100000}` : server.url;
  chrome = await launchChrome({ port: 9377, profile: 'chrome-profile-check', width: 1440, height: 900 });
  const { send, errors } = chrome;
  const ev = body => chrome.evaluate(`const S = () => window.__app.store.get(), A = window.__app.actions, D = window.__app.data; ${body}`);
  const click = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  const key = async (k, code, vk, text) => {
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  };
  const centre = sel => ev(`const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, w: r.width, h: r.height };`);
  const pillAt = k => ev(`const r = document.querySelectorAll('#metricBar button')[${k}].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
  /* how many shapes and tiles are not in the colour their value has for the month on show */
  const MISMATCH = `
    const tag = document.querySelector('script[type=module]').src.split('?')[1];
    const { metricById } = await import(new URL('js/config.js?' + tag, location.href).href);
    const s = S(), m = metricById(s.metricId);
    const norm = c => { const p = d3.color(c); return p ? p.formatRgb() : c; };
    const wrongShapes = [...document.querySelectorAll('#map path.state')].filter(p =>
      norm(p.getAttribute('fill')) !== norm(D.fillFor(m, D.byState.get(p.__data__.properties.name).vals[m.col][s.idx]))).length;
    const wrongTiles = [...document.querySelectorAll('#map g.cell')].filter(g =>
      norm(g.querySelector('rect').getAttribute('fill')) !== norm(D.fillFor(m, g.__data__.vals[m.col][s.idx]))).length;
    return { metric: s.metricId, idx: s.idx, wrongShapes, wrongTiles };`;

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await send('Page.navigate', { url: base });
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) { ready = await ev(`return !!(window.__app && S().geoReady);`).catch(() => false); if (!ready) await sleep(250); }
  await ev(`await document.fonts.ready; await new Promise(r => setTimeout(r, 600));`);

  const info = await ev(`return { tag: document.querySelector('script[type=module]').getAttribute('src'), d3: d3.version, states: document.querySelectorAll('#map path.state').length, ua: navigator.userAgent.match(/Chrome\\/[\\d.]+/)[0] };`);
  check(`${live ? 'the published site' : 'the copy in this folder'} loads in ${info.ua} at ${versionTag} with no errors`, ready && info.tag.endsWith(versionTag) && info.states === 51 && !errors.length, { info, errors });

  await ev(`A.seek(30);`); await sleep(100);
  const p2 = await pillAt(2);
  await click(p2.x, p2.y);
  await key('ArrowRight', 'ArrowRight', 39);
  await sleep(900);
  const r1 = await ev(MISMATCH);
  check('metric button, then ArrowRight straight away: map colours match the new month', r1.metric === 'ur' && r1.idx === 31 && r1.wrongShapes === 0 && r1.wrongTiles === 0, r1);

  const p4 = await pillAt(4), tl = await centre('#timeline');
  await click(p4.x, p4.y);
  await click(tl.left + tl.w * 0.8, tl.top + tl.h * 0.35);
  await sleep(900);
  const r2 = await ev(MISMATCH);
  check('metric button, then a click on the timeline straight away: map colours match', r2.metric === 'openRate' && r2.wrongShapes === 0 && r2.wrongTiles === 0, r2);

  const p0 = await pillAt(0);
  await click(p0.x, p0.y);
  await sleep(150);
  const mid = await ev(MISMATCH);
  await sleep(800);
  const r3 = await ev(MISMATCH);
  check('metric button alone: colours still fade (mid-fade differs), then match', mid.wrongShapes > 0 && r3.metric === 'lfpr' && r3.wrongShapes === 0 && r3.wrongTiles === 0, { midFade: mid.wrongShapes, end: r3 });

  const play = await centre('#playBtn');
  await ev(`A.seek(0);`);
  await click(play.x, play.y); await sleep(1600);
  const pl1 = await ev(`return { idx: S().idx, playing: S().playing };`);
  const during = await ev(MISMATCH);
  await key(' ', 'Space', 32, ' '); await sleep(700);
  const pl2 = await ev(`return { idx: S().idx, playing: S().playing };`);
  const after = await ev(MISMATCH);
  check('playback runs, Space pauses it, and the map ends on the paused month', pl1.playing && pl1.idx >= 3 && !pl2.playing && after.wrongShapes === 0 && after.wrongTiles === 0, { pl1, pl2, during, after });

  await ev(`A.setMetric('quitR'); A.play();`); await sleep(1200);
  await ev(`A.pause();`); await sleep(500);
  const r4 = await ev(MISMATCH);
  check('metric change, then playback, then pause: map colours match', r4.wrongShapes === 0 && r4.wrongTiles === 0, r4);

  check('no console or script errors during the run', !errors.length, errors);
} catch (err) {
  check('the Chrome run completed', false, err.message);
} finally {
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass || r.detail === undefined ? '' : '\n      ' + JSON.stringify(r.detail).slice(0, 1200)}`);
  console.log(`\n${results.filter(r => r.pass).length} passed, ${results.filter(r => !r.pass).length} failed`);
  await chrome?.close();
  server?.stop();
  process.exitCode = results.every(r => r.pass) ? 0 : 1;
}
