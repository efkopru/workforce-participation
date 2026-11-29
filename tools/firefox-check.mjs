/* Firefox checks for the atlas, with real pointer and keyboard input (WebDriver BiDi): loading,
   layout, the keyboard, the dialog, the timeline, the map, the state list, playback, shared
   links, a phone-sized window and the map's colours under quick changes.
   Usage: node tools/firefox-check.mjs            every group, on the copy in this folder
          node tools/firefox-check.mjs <group>    only the groups whose name contains <group>
          node tools/firefox-check.mjs live       two checks of the published site
   A full run takes about a minute and names the folder it left its screenshots in. */

import { join } from 'node:path';
import { SITE, d3Version, sleep, startServer, versionTag, workDir } from './common.mjs';
import { launchFirefox, KEY } from './firefox-harness.mjs';

const only = process.argv[2];

const results = [], notes = [];
const check = (name, pass, detail) => results.push({ name, pass: !!pass, detail });
const note = (name, value) => notes.push({ name, value });
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

let server, ff;
const PRE = `const S = () => window.__app.store.get(), A = window.__app.actions, D = window.__app.data;\n`;
const ev = body => ff.evaluate(PRE + body);
const S = () => ev(`return S();`);
let shots = 0;
const shot = async name => { await ff.screenshot(join(workDir, name)); shots++; };
let n = 0;
const open = async (hash = '') => {
  await ff.navigate(`${server.url}?r=${++n}${hash}`);
  const ok = await ff.waitFor(`return !!(window.__app && window.__app.store.get().geoReady)`, 20000);
  if (!ok) throw new Error('app did not become ready');
  await ff.evaluate(`await document.fonts.ready; await new Promise(r => setTimeout(r, 500));`);
  /* Without real focus Firefox matches no :focus and presses no button on Space or Enter, even
     on a page with no script at all, so nothing about the keyboard could be concluded. */
  if (hash !== 'unfocused-ok' && !(await ff.evaluate(`return document.hasFocus();`))) throw new Error('harness: the page does not have focus');
};
const active = () => ev(`const el = document.activeElement;
  return { id: el.id, tag: el.tagName, cls: String(el.className?.baseVal ?? el.className), text: (el.textContent || '').trim().slice(0, 30), visible: el.matches(':focus-visible') };`);
const ringOf = sel => ev(`const cs = getComputedStyle(${sel ? `document.querySelector(${JSON.stringify(sel)})` : 'document.activeElement'});
  return { style: cs.outlineStyle, width: cs.outlineWidth };`);
/* the live group reads the published site, so it runs only when asked for */
const group = async (name, fn) => {
  if (only ? !name.includes(only) : name === 'live') return;
  try { await fn(); } catch (err) { check(`[${name}] ran to the end`, false, err.message); }
};

try {
  server = await startServer(8199);
  /* started on the app itself: a Firefox started on about:blank keeps focus in its address bar */
  ff = await launchFirefox({ startUrl: `${server.url}?r=0` });
  await ff.waitFor(`return !!(window.__app && window.__app.store.get().geoReady)`, 20000);
  note('browser', `${ff.session.capabilities.browserName} ${ff.session.capabilities.browserVersion}`);
  await ff.setViewport(1440, 900);

  await group('load', async () => {
    await open();
    const info = await ev(`return { d3: d3.version, has: CSS.supports('selector(:has(a))'), dialog: typeof HTMLDialogElement,
      states: document.querySelectorAll('#map path.state').length, tag: document.querySelector('script[type=module]').getAttribute('src') };`);
    check('loads; D3 passes its integrity check; 51 state shapes drawn', info.d3 === d3Version && info.states === 51, info);
    check(':has() and <dialog> are supported', info.has && info.dialog === 'function', info);
    check('no console or script errors on load', !ff.logs.some(l => l.level === 'error'), ff.logs.filter(l => l.level === 'error'));
  });

  await group('layout', async () => {
    await open();
    const lay = await ev(`const de = document.documentElement; return { sw: de.scrollWidth, sh: de.scrollHeight, cw: de.clientWidth, ch: de.clientHeight, iw: innerWidth, ih: innerHeight };`);
    note('desktop layout', lay);
    check('desktop 1440x900: no sideways overflow', lay.sw <= lay.cw, lay);
    check('desktop 1440x900: the whole atlas fits the window', lay.sh <= lay.ch, lay);
    await ev(`A.seek(3); A.setMetric('lfprD');`);
    await sleep(700);
    const lg = await ev(`const bar = document.querySelector('#legend .lg-bar').getBoundingClientRect();
      const spans = [...document.querySelectorAll('#legend .lg-labels span')].map(s => { const r = s.getBoundingClientRect(); return { t: s.textContent, l: +r.left.toFixed(1), r: +r.right.toFixed(1), c: +((r.left + r.right) / 2).toFixed(1) }; });
      return { barL: +bar.left.toFixed(1), barR: +bar.right.toFixed(1), barC: +((bar.left + bar.right) / 2).toFixed(1), spans };`);
    check('legend: centre label sits under the centre of the bar, end labels inside it',
      near(lg.spans[1].c, lg.barC, 1.5) && lg.spans[0].l >= lg.barL - 1 && lg.spans[2].r <= lg.barR + 1, lg);
    const bars = await ev(`return [...document.querySelectorAll('.rk-row')].map(row => {
      const t = row.querySelector('.rk-track').getBoundingClientRect(), b = row.querySelector('.rk-bar').getBoundingClientRect(), base = row.querySelector('.rk-base'), br = base.getBoundingClientRect();
      return { name: row.querySelector('.rk-name').textContent, h: +row.getBoundingClientRect().height.toFixed(1), w: +b.width.toFixed(1),
        inside: b.left >= t.left - 0.6 && b.right <= t.right + 0.6, baseShown: !base.hidden,
        touchesBase: Math.abs(b.left - br.left) < 2.5 || Math.abs(b.right - br.left) < 2.5 }; });`);
    note('rank row heights', [...new Set(bars.map(b => b.h))]);
    check('comparison bars (change metric): inside their track and touching the baseline',
      bars.length === 10 && bars.every(b => b.inside && b.baseShown && b.touchesBase), bars);
  });

  await group('space', async () => {
    await open();
    await ff.clickSel('#playBtn'); await sleep(250);
    const a1 = await S(), act1 = await active();
    check('a mouse click on Play starts playback', a1.playing === true, { playing: a1.playing, active: act1 });
    await ff.press(KEY.Space); await sleep(500);
    const a2 = await S();
    check('Space after a mouse click on Play pauses, and releasing it does not press the button again', a2.playing === false, { playing: a2.playing });
    await ff.press(KEY.Space); await sleep(300);
    const a3 = await S();
    await ff.press(KEY.Space); await sleep(300);
    const a4 = await S();
    check('Space keeps toggling: play, then pause', a3.playing === true && a4.playing === false, [a3.playing, a4.playing]);

    await ff.clickSel('#themeBtn'); await sleep(150);
    const t1 = await ev(`return document.documentElement.dataset.theme;`);
    await ff.press(KEY.Space); await sleep(300);
    const t2 = await ev(`return { theme: document.documentElement.dataset.theme, playing: S().playing };`);
    await ff.press(KEY.Space); await sleep(300);
    const t3 = await ev(`return { theme: document.documentElement.dataset.theme, playing: S().playing };`);
    check('Space after a mouse click on the theme button plays; the theme is not switched back',
      t1 === 'dark' && t2.theme === 'dark' && t2.playing === true && t3.theme === 'dark' && t3.playing === false, { t1, t2, t3 });
    await ff.clickSel('#themeBtn'); await sleep(150);

    const pill = await ev(`const b = document.querySelectorAll('#metricBar button')[2]; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: b.textContent };`);
    await ff.click(pill.x, pill.y); await sleep(500);
    const m1 = await S();
    await ff.press(KEY.Space); await sleep(300);
    const m2 = await S();
    await ff.press(KEY.Space); await sleep(300);
    const m3 = await S();
    check('Space after a mouse click on a metric button plays, then pauses',
      m1.metricId === 'ur' && m2.playing === true && m2.metricId === 'ur' && m3.playing === false, { pill: pill.text, m1: m1.metricId, m2: m2.playing, m3: m3.playing });
  });

  await group('tab', async () => {
    await open();
    await ff.press(KEY.Tab); await sleep(100);
    const f1 = await active(), ring = await ringOf();
    check('Tab moves focus to the first control (About the data) and shows a focus ring',
      f1.id === 'aboutBtn' && f1.visible && ring.style === 'solid' && ring.width === '2px', { f1, ring });
    await ff.press(KEY.Space); await sleep(300);
    const d1 = await ev(`return { open: document.getElementById('about').open, playing: S().playing, active: document.activeElement.id };`);
    check('Space on the Tab-focused About button opens the dialog and does not start playback', d1.open === true && d1.playing === false, d1);
    const i0 = (await S()).idx;
    await ff.press(KEY.ArrowRight); await sleep(100);
    const i1 = (await S()).idx;
    check('arrow keys do not move the month while the dialog is open', i1 === i0, { i0, i1 });
    await ff.press(KEY.Escape); await sleep(300);
    const d2 = await ev(`return { open: document.getElementById('about').open, active: document.activeElement.id };`);
    check('Esc closes the dialog and focus returns to the About button', d2.open === false && d2.active === 'aboutBtn', d2);

    await ff.press(KEY.Tab); await ff.press(KEY.Tab); await sleep(100);
    const f2 = await active();
    await ff.press(KEY.Space); await sleep(500);
    const v1 = await S();
    check('Tab to Grid, Space presses it: grid view, no playback', f2.text === 'Grid' && v1.view === 'grid' && v1.playing === false, { f2, view: v1.view, playing: v1.playing });
    await ff.chord(KEY.Shift, KEY.Tab); await sleep(100);
    const f3 = await active();
    await ff.press(KEY.Enter); await sleep(500);
    const v2 = await S();
    check('Shift+Tab to Map, Enter presses it: back from grid to map view', v1.view === 'grid' && f3.text === 'Map' && v2.view === 'geo', { f3, before: v1.view, view: v2.view });
  });

  await group('dialog', async () => {
    await open();
    await ff.clickSel('#aboutBtn'); await sleep(300);
    const g = await ev(`const d = document.getElementById('about'), r = d.getBoundingClientRect(), b = d.querySelector('.modal-body').getBoundingClientRect();
      return { open: d.open, rect: [r.left, r.top, r.right, r.bottom].map(Math.round), vw: innerWidth, vh: innerHeight,
        backdrop: getComputedStyle(d, '::backdrop').backgroundColor, active: document.activeElement.id, bodyX: b.left + b.width / 2, bodyY: b.top + 60 };`);
    note('dialog', g);
    check('a mouse click opens the dialog, inside the window',
      g.open && g.rect[0] >= 0 && g.rect[1] >= 0 && g.rect[2] <= g.vw && g.rect[3] <= g.vh, g);
    await ff.click(g.bodyX, g.bodyY); await sleep(200);
    check('a click inside the dialog leaves it open', (await ev(`return document.getElementById('about').open;`)) === true);
    await ff.click(12, 12); await sleep(300);
    const o2 = await ev(`return { open: document.getElementById('about').open, active: document.activeElement.id };`);
    check('a click on the backdrop closes it', o2.open === false, o2);
    await ff.clickSel('#aboutBtn'); await sleep(300);
    await ff.clickSel('#modalClose'); await sleep(300);
    check('the close button closes it', (await ev(`return document.getElementById('about').open;`)) === false);
    await ff.clickSel('#aboutBtn'); await sleep(300);
    await ff.press(KEY.Escape); await sleep(300);
    const o4 = await ev(`return { open: document.getElementById('about').open, active: document.activeElement.id };`);
    check('Esc closes a dialog opened with the mouse', o4.open === false, o4);
  });

  await group('arrows', async () => {
    await open();
    await ff.clickSel('header.top h1'); await sleep(100);
    const i0 = (await S()).idx;
    await ff.press(KEY.ArrowRight); await ff.press(KEY.ArrowRight); await sleep(100);
    const i1 = (await S()).idx;
    await ff.press(KEY.ArrowLeft); await sleep(100);
    const i2 = (await S()).idx;
    check('ArrowRight and ArrowLeft step the month', i1 === i0 + 2 && i2 === i0 + 1, { i0, i1, i2 });
    await ev(`A.select('Texas');`); await sleep(200);
    await ff.press(KEY.Escape); await sleep(200);
    check('Esc clears the selected state', (await S()).selected === null);
    await ff.press(KEY.Space); await sleep(300);
    const p1 = (await S()).playing;
    await ff.press(KEY.Space); await sleep(300);
    const p2 = (await S()).playing;
    check('Space with no control focused plays, then pauses', p1 === true && p2 === false, { p1, p2 });
  });

  await group('slider', async () => {
    await open();
    await ev(`document.getElementById('playBtn').focus();`);
    await ff.press(KEY.Tab); await sleep(100);
    const f = await active(), ring = await ringOf();
    check('Tab from the play button reaches the timeline, with a focus ring', f.id === 'timeline' && f.visible && ring.style === 'solid', { f, ring });
    const seq = [];
    for (const k of ['End', 'Home', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft']) {
      await ff.press(KEY[k]); await sleep(60);
      seq.push((await S()).idx);
    }
    const N = await ev(`return D.N;`);
    check('timeline keys: End, Home, PageUp, PageDown, ArrowUp, ArrowDown, ArrowRight, ArrowLeft',
      JSON.stringify(seq) === JSON.stringify([N - 1, 0, 12, 0, 1, 0, 1, 0]), seq);
    const aria = await ev(`const t = document.getElementById('timeline'); return { now: t.getAttribute('aria-valuenow'), text: t.getAttribute('aria-valuetext'), min: t.getAttribute('aria-valuemin'), max: t.getAttribute('aria-valuemax') };`);
    check('the timeline reports its month', aria.now === '0' && aria.text === 'January 2020' && aria.max === String(N - 1), aria);
    await ff.press(KEY.Space); await sleep(300);
    const p1 = (await S()).playing;
    await ff.press(KEY.Space); await sleep(300);
    const p2 = (await S()).playing;
    check('Space on the focused timeline plays, then pauses', p1 === true && p2 === false, { p1, p2 });
  });

  await group('timeline-pointer', async () => {
    await open();
    const dot = id => ev(`const c = [...document.querySelectorAll('#timeline circle.ch')].find(el => el.__data__.id === ${JSON.stringify(id)});
      const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: +r.width.toFixed(1), h: +r.height.toFixed(1), idx: c.__data__.idx };`);
    const shock = await dot('shock');
    await ff.click(shock.x, shock.y); await sleep(500);
    const s1 = await S();
    check('clicking a dot under the timeline opens its chapter', s1.chapterId === 'shock' && s1.idx === shock.idx && s1.metricId === 'ur',
      { dot: shock, state: { chapterId: s1.chapterId, idx: s1.idx, metricId: s1.metricId } });
    const resign = await dot('resign');
    await ff.click(resign.x + 6, resign.y); await sleep(500);
    const s2 = await S();
    check('a click 6px beside a dot still opens its chapter (larger hit target)', s2.chapterId === 'resign' && s2.metricId === 'quitR', { chapterId: s2.chapterId, metricId: s2.metricId });
    const tl = await ff.box('#timeline');
    const y = tl.top + tl.h * 0.35;
    const N = await ev(`return D.N;`);
    await ff.drag(tl.left + tl.w * 0.3, y, tl.left + tl.w * 0.7, y); await sleep(200);
    const s3 = await S();
    check('dragging across the timeline scrubs to where the pointer is released',
      Math.abs(s3.idx - Math.round(0.7 * (N - 1))) <= 2 && s3.playing === false && s3.chapterId === null, { idx: s3.idx, expected: Math.round(0.7 * (N - 1)), chapterId: s3.chapterId });
    const today = await dot('today');
    await ff.drag(today.x, today.y, today.x - 200, today.y); await sleep(200);
    const s4 = await S();
    check('a press on a dot that turns into a drag scrubs instead of opening the chapter', s4.chapterId === null && s4.idx < today.idx - 5, { idx: s4.idx, chapterId: s4.chapterId });
    await ff.click(tl.left + tl.w * 0.5, y); await sleep(200);
    const s5 = await S();
    check('a click on the chart jumps to that month', Math.abs(s5.idx - Math.round(0.5 * (N - 1))) <= 2, { idx: s5.idx });
  });

  await group('map', async () => {
    await open();
    const tx = await ev(`const p = [...document.querySelectorAll('#map path.state')].find(el => el.__data__.properties.name === 'Texas');
      const r = p.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, hit: document.elementFromPoint(x, y) === p };`);
    await ff.move(tx.x - 4, tx.y - 4); await ff.move(tx.x, tx.y); await sleep(250);
    const h1 = await ev(`const t = document.getElementById('tooltip'), r = t.getBoundingClientRect();
      return { shown: !t.hidden, text: t.textContent.slice(0, 40), inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        hover: !!document.querySelector('#map .state-outline:not(.selected)').getAttribute('d') };`);
    check('hovering a state shows its tooltip and outline', tx.hit && h1.shown && /Texas/.test(h1.text) && h1.inView && h1.hover, { tx, h1 });
    await ff.click(tx.x, tx.y); await sleep(400);
    const c1 = await ev(`return { selected: S().selected, outline: !!document.querySelector('#map .state-outline.selected').getAttribute('d'),
      h2: document.querySelector('#panel h2').textContent, sparks: document.querySelectorAll('#sparks svg').length };`);
    check('clicking a state selects it: outline, panel title and five trend charts', c1.selected === 'Texas' && c1.outline && c1.h2 === 'Texas' && c1.sparks === 5, c1);
    await ff.clickSel('header.top h1'); await sleep(250);
    const h2 = await ev(`return { shown: !document.getElementById('tooltip').hidden, hover: document.querySelector('#map .state-outline:not(.selected)').getAttribute('d') };`);
    check('moving off the map hides the tooltip and the hover outline', h2.shown === false && !h2.hover, h2);
    const sp = await ev(`return [...document.querySelectorAll('#sparks svg')].map(svg => { const d = svg.querySelector('circle.cursor-dot').getBoundingClientRect();
      return { vbW: svg.viewBox.baseVal.width, cw: svg.parentNode.clientWidth, dotW: +d.width.toFixed(2), dotH: +d.height.toFixed(2) }; });`);
    check('trend charts are drawn at their real width, so their dots are round', sp.length === 5 && sp.every(s => s.vbW === s.cw && Math.abs(s.dotW - s.dotH) < 0.4), sp);
    const first = await ff.box('#sparks svg');
    const N = await ev(`return D.N;`);
    await ff.click(first.left + first.w * 0.5, first.y); await sleep(200);
    const s2 = await S();
    check('clicking a trend chart moves the month', Math.abs(s2.idx - Math.round(0.5 * (N - 1))) <= 2, { idx: s2.idx });
    await ff.clickSel('#closeSel'); await sleep(300);
    check('the close button returns to the national view', (await S()).selected === null);
    await ff.clickSel('#viewToggle button[data-view="grid"]'); await sleep(600);
    const oh = await ev(`const g = [...document.querySelectorAll('#map g.cell')].find(el => el.__data__.name === 'Ohio'); const r = g.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
    await ff.click(oh.x, oh.y); await sleep(400);
    const g1 = await ev(`return { view: S().view, selected: S().selected, cls: [...document.querySelectorAll('#map g.cell.selected')].map(el => el.__data__.name) };`);
    check('grid view: clicking a tile selects that state', g1.view === 'grid' && g1.selected === 'Ohio' && g1.cls.join() === 'Ohio', g1);
  });

  await group('picker', async () => {
    await open();
    const geo = await ev(`const l = document.querySelector('.state-pick').getBoundingClientRect(), sel = document.getElementById('statePick'), s = sel.getBoundingClientRect();
      const cx = l.left + l.width / 2, cy = l.top + l.height / 2;
      return { label: [l.left, l.top, l.width, l.height].map(v => +v.toFixed(1)), select: [s.left, s.top, s.width, s.height].map(v => +v.toFixed(1)),
        opacity: getComputedStyle(sel).opacity, hit: document.elementFromPoint(cx, cy) === sel, options: sel.options.length };`);
    check('the state list covers its label and receives the click',
      geo.hit && geo.opacity === '0' && geo.options === 52 && near(geo.label[2], geo.select[2], 2) && near(geo.label[3], geo.select[3], 2), geo);
    await ev(`document.querySelector('#metricBar button:last-of-type').focus();`);
    await ff.press(KEY.Tab); await sleep(100);
    const f1 = await active(), ring = await ringOf('.state-pick');
    check('Tab from the last metric button reaches the state list; its label shows the focus ring', f1.id === 'statePick' && ring.style === 'solid', { f1, ring });
    const i0 = (await S()).idx;
    await ff.press(KEY.ArrowDown); await sleep(300);
    const p1 = await ev(`return { selected: S().selected, value: document.getElementById('statePick').value, active: document.activeElement.id, idx: S().idx };`);
    check('ArrowDown in the list selects the first state at once and keeps focus on the list',
      p1.selected === 'Alabama' && p1.value === 'Alabama' && p1.active === 'statePick' && p1.idx === i0, p1);
    await ff.press(KEY.ArrowDown); await sleep(300);
    const p2 = await ev(`return { selected: S().selected, value: document.getElementById('statePick').value, active: document.activeElement.id };`);
    check('a second ArrowDown moves on to the next state', p2.selected === 'Alaska' && p2.active === 'statePick', p2);
    await ff.press('t'); await sleep(400);
    const p3 = await ev(`return { selected: S().selected, value: document.getElementById('statePick').value, active: document.activeElement.id };`);
    check('typing a letter jumps to a state starting with it', /^T/.test(p3.selected || ''), p3);
    if (p1.selected !== 'Alabama') {
      await ff.press(KEY.Enter); await sleep(300);
      const p4 = await ev(`return { selected: S().selected, value: document.getElementById('statePick')?.value };`);
      await ff.press(KEY.Tab); await sleep(300);
      const p5 = await ev(`return { selected: S().selected };`);
      check('(fallback) the choice applies on Enter or on leaving the list', !!p4.selected || !!p5.selected, { p4, p5 });
    }
  });

  await group('rank', async () => {
    await open();
    const r0 = await ev(`const b = document.querySelector('#rk-hi button.rk-row'), r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, name: b.querySelector('.rk-name').textContent, h: +r.height.toFixed(1) };`);
    await ff.click(r0.x, r0.y); await sleep(300);
    const sel0 = (await S()).selected;
    check('clicking a row in "How states compare" selects that state', sel0 === r0.name, { row: r0, selected: sel0 });
    await ff.press(KEY.Escape); await sleep(300);
    await ev(`document.getElementById('statePick').focus();`);
    await ff.press(KEY.Tab); await sleep(100);
    const f = await active();
    await ff.press(KEY.Space); await sleep(300);
    const s1 = await ev(`return { selected: S().selected, playing: S().playing, active: document.activeElement.id };`);
    check('Tab to a row and Space selects it without starting playback; focus stays in the panel',
      f.cls.includes('rk-row') && s1.selected === r0.name && s1.playing === false && s1.active === 'statePick', { f, s1 });
  });

  await group('playback', async () => {
    await open();
    await ev(`A.seek(0);`);
    await ff.clickSel('#playBtn'); await sleep(2600);
    const p1 = await ev(`return { idx: S().idx, playing: S().playing, label: document.getElementById('playBtn').getAttribute('aria-label') };`);
    await ff.clickSel('#playBtn'); await sleep(300);
    const p2 = await ev(`return { idx: S().idx, playing: S().playing, label: document.getElementById('playBtn').getAttribute('aria-label'), hash: location.hash };`);
    check('playback advances about three months a second and the button label follows',
      p1.playing && p1.idx >= 5 && p1.idx <= 9 && p1.label === 'Pause' && !p2.playing && p2.label === 'Play', { p1, p2 });
    await ev(`A.seek(D.N - 3);`);
    await ff.clickSel('#playBtn'); await sleep(1800);
    const p3 = await ev(`return { idx: S().idx, last: D.N - 1, playing: S().playing };`);
    check('playback stops by itself at the last month', p3.idx === p3.last && p3.playing === false, p3);
  });

  await group('permalink', async () => {
    await open();
    await ev(`location.hash = '#m=ur&t=2020-04&s=Michigan';`); await sleep(400);
    const s1 = await ev(`return { m: S().metricId, idx: S().idx, sel: S().selected, view: S().view, hash: location.hash };`);
    check('a link pasted into the open page switches to that view', s1.m === 'ur' && s1.idx === 3 && s1.sel === 'Michigan' && s1.view === 'geo', s1);
    await open('#m=awr&t=2022-03&v=grid');
    const s2 = await ev(`return { m: S().metricId, idx: S().idx, view: S().view, chapterId: S().chapterId };`);
    check('a link opened fresh shows its view', s2.m === 'awr' && s2.idx === 26 && s2.view === 'grid', s2);
  });

  await group('shots', async () => {
    await ff.setViewport(1440, 900);
    await open();
    await shot('firefox-desktop-light.png');
    await ev(`A.select('Texas'); A.setMetric('lfprD'); A.seek(10);`); await sleep(800);
    await shot('firefox-desktop-state.png');
    await ev(`A.select(null);`); await sleep(400);
    await ff.clickSel('#themeBtn'); await sleep(500);
    await shot('firefox-desktop-dark.png');
    await ff.clickSel('#aboutBtn'); await sleep(500);
    await shot('firefox-dialog-dark.png');
    await ff.press(KEY.Escape); await sleep(200);
    await ff.clickSel('#themeBtn'); await sleep(200);
    check('screenshots taken', true);
  });

  await group('phone', async () => {
    await ff.setViewport(375, 812);
    await open();
    const lay = await ev(`const de = document.documentElement, cs = sel => getComputedStyle(document.querySelector(sel)).display, bar = document.getElementById('metricBar');
      return { sw: de.scrollWidth, cw: de.clientWidth, wide: cs('.pick-wide'), narrow: cs('.pick-narrow'), barScrolls: bar.scrollWidth > bar.clientWidth };`);
    check('phone 375x812: no sideways overflow; the short "States" label is used', lay.sw <= lay.cw && lay.wide === 'none' && lay.narrow !== 'none', lay);
    await ev(`A.select('District of Columbia');`); await sleep(400);
    const head = await ev(`const h = document.querySelector('#panel h2'), r = document.createRange(); r.selectNodeContents(h);
      return { text: h.textContent, lines: r.getClientRects().length, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };`);
    check('phone: the longest state name stays on one line beside the list', head.lines === 1 && head.sw <= head.cw, head);
    await ev(`document.querySelector('#panel').scrollIntoView({ block: 'start' });`); await sleep(200);
    await shot('firefox-phone-state.png');
    await ev(`A.select(null); A.setMetric('hireR');`); await sleep(500);
    const pillVis = await ev(`const row = document.getElementById('metricBar').getBoundingClientRect(), a = document.querySelector('#metricBar .active').getBoundingClientRect();
      return { text: document.querySelector('#metricBar .active').textContent, inView: a.left >= row.left - 1 && a.right <= row.right + 1 };`);
    check('phone: the active metric button is scrolled into view', pillVis.inView, pillVis);
    const dot = await ev(`const c = [...document.querySelectorAll('#timeline circle.ch')].find(el => el.__data__.id === 'shortage'); c.scrollIntoView({ block: 'center' });
      await new Promise(r => setTimeout(r, 200)); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
    await ff.click(dot.x, dot.y); await sleep(500);
    const sd = await S();
    check('phone: a timeline dot opens its chapter', sd.chapterId === 'shortage' && sd.metricId === 'awr', { chapterId: sd.chapterId, metricId: sd.metricId });
    await ev(`A.gotoChapter(D.chapters[0]); window.scrollTo(0, 0);`); await sleep(600);
    await shot('firefox-phone.png');
    await ff.setViewport(1440, 900);
  });

  /* The map's colours must match the month and metric on show, however quickly one change
     follows another (a metric change fades over 420 ms; a month change is immediate). */
  await group('race', async () => {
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
    const pillAt = async k => ev(`const b = document.querySelectorAll('#metricBar button')[${k}]; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);

    await open();
    await ev(`A.seek(30);`); await sleep(100);
    const settled = await ev(MISMATCH);
    check('map colours match the month on show (settled view)', settled.wrongShapes === 0 && settled.wrongTiles === 0, settled);

    const p2 = await pillAt(2);
    await ff.click(p2.x, p2.y);
    await ff.press(KEY.ArrowRight);
    await sleep(900);
    const r1 = await ev(MISMATCH);
    check('metric button, then ArrowRight straight away: map colours match the new month', r1.metric === 'ur' && r1.idx === 31 && r1.wrongShapes === 0 && r1.wrongTiles === 0, r1);

    const p4 = await pillAt(4), tl = await ff.box('#timeline');
    await ff.click(p4.x, p4.y);
    await ff.click(tl.left + tl.w * 0.8, tl.top + tl.h * 0.35);
    await sleep(900);
    const r2 = await ev(MISMATCH);
    check('metric button, then a click on the timeline straight away: map colours match', r2.metric === 'openRate' && r2.wrongShapes === 0 && r2.wrongTiles === 0, r2);

    const p0 = await pillAt(0);
    await ff.click(p0.x, p0.y);
    await sleep(150);
    const mid = await ev(MISMATCH);
    await sleep(800);
    const r3 = await ev(MISMATCH);
    check('metric button alone: colours still fade (mid-fade differs), then match', mid.wrongShapes > 0 && r3.metric === 'lfpr' && r3.wrongShapes === 0 && r3.wrongTiles === 0, { midFade: mid.wrongShapes, end: r3 });

    await ev(`A.setMetric('quitR'); A.play();`); await sleep(1200);
    await ev(`A.pause();`); await sleep(500);
    const r4 = await ev(MISMATCH);
    check('metric change, then playback, then pause: map colours match', r4.wrongShapes === 0 && r4.wrongTiles === 0, r4);
  });

  /* Control: does the Space test have teeth? Stop the app's keyup handler from running and see
     whether Firefox then presses the mouse-focused Play button a second time on release. */
  await group('counterfactual', async () => {
    await open();
    await ev(`window.addEventListener('keyup', e => { if (e.key === ' ') e.stopImmediatePropagation(); }, true);`);
    await ff.clickSel('#playBtn'); await sleep(250);
    const a1 = (await S()).playing;
    await ff.press(KEY.Space); await sleep(500);
    const a2 = (await S()).playing;
    note('control, app keyup guard disabled: playing after click / after Space', { afterClick: a1, afterSpace: a2,
      meaning: a2 ? 'Firefox pressed Play again on release: the guard is needed, and the test can fail' : 'no second press: the guard is not needed in this Firefox' });
  });

  await group('live', async () => {
    const before = ff.logs.length;
    await ff.navigate(SITE + '?r=ff');
    const ok = await ff.waitFor(`return !!(window.__app && window.__app.store.get().geoReady)`, 25000);
    const info = ok ? await ff.evaluate(`return { tag: document.querySelector('script[type=module]').getAttribute('src'), d3: d3.version, states: document.querySelectorAll('#map path.state').length };`) : null;
    const errors = ff.logs.slice(before).filter(l => l.level === 'error');
    check(`the published site loads in Firefox at ${versionTag} with no errors`, ok && info.tag.endsWith(versionTag) && info.states === 51 && !errors.length, { info, errors });
    /* the colour check on the published copy: metric, then the next month straight away */
    await ff.evaluate(`const A = window.__app.actions; A.seek(30); A.setMetric('ur'); A.step(1); await new Promise(r => setTimeout(r, 1000));`);
    const wrong = await ff.evaluate(`
      const D = window.__app.data, s = window.__app.store.get();
      const tag = document.querySelector('script[type=module]').src.split('?')[1];
      const { metricById } = await import(new URL('js/config.js?' + tag, location.href).href);
      const m = metricById(s.metricId), norm = c => { const p = d3.color(c); return p ? p.formatRgb() : c; };
      return { metric: s.metricId, idx: s.idx, wrongShapes: [...document.querySelectorAll('#map path.state')].filter(p =>
        norm(p.getAttribute('fill')) !== norm(D.fillFor(m, D.byState.get(p.__data__.properties.name).vals[m.col][s.idx]))).length };`);
    check('published site in Firefox: metric, then the next month at once, leaves the map on the right colours', wrong.metric === 'ur' && wrong.idx === 31 && wrong.wrongShapes === 0, wrong);
  });
} catch (err) {
  check('the Firefox run completed', false, err.message);
} finally {
  const cut = v => { const s = JSON.stringify(v); return s && s.length > 1500 ? s.slice(0, 1500) + '…' : s; };
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass || r.detail === undefined ? '' : '\n      ' + cut(r.detail)}`);
  console.log(`\n${results.filter(r => r.pass).length} passed, ${results.filter(r => !r.pass).length} failed`);
  for (const nt of notes) console.log(`note  ${nt.name}: ${cut(nt.value)}`);
  if (ff) {
    const seen = new Set();
    for (const l of ff.logs) { const k = `${l.level}|${l.text}`; if (seen.has(k) || l.level === 'debug' || l.level === 'info') continue; seen.add(k); console.log(`log   [${l.level}/${l.type}] ${String(l.text).slice(0, 300)}`); }
    await ff.close();
  }
  server?.stop();
  if (shots) console.log(`\n${shots} screenshots are in ${workDir}`);
  process.exitCode = results.every(r => r.pass) ? 0 : 1;
}
