/* Drives a headless Firefox over WebDriver BiDi. It runs with a throwaway profile of its own
   (-no-remote), so a Firefox you have open is not touched. Input goes through
   input.performActions, so clicks and key presses are real browser input, not synthetic DOM
   events. */

import { spawn, execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { browserPath, sleep, workDir } from './common.mjs';

/* WebDriver names the keys that type nothing with code points in a private-use block. */
const wd = n => String.fromCodePoint(0xE000 + n);
export const KEY = {
  Tab: wd(0x04), Enter: wd(0x07), Shift: wd(0x08), Control: wd(0x09), Alt: wd(0x0A), Escape: wd(0x0C),
  Space: ' ', PageUp: wd(0x0E), PageDown: wd(0x0F), End: wd(0x10), Home: wd(0x11),
  ArrowLeft: wd(0x12), ArrowUp: wd(0x13), ArrowRight: wd(0x14), ArrowDown: wd(0x15),
};

const PREFS = {
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'browser.startup.homepage_override.mstone': 'ignore',
  'startup.homepage_welcome_url': 'about:blank',
  'startup.homepage_welcome_url.additional': '',
  'datareporting.policy.dataSubmissionEnabled': false,
  'datareporting.healthreport.uploadEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
  'app.update.disabledForTesting': true,
  'browser.sessionstore.resume_from_crash': false,
  'ui.prefersReducedMotion': 0,
  /* a headless window is never the OS foreground window; without this it never counts as
     focused, so :focus does not match and Space/Enter do not press the focused button */
  'focusmanager.testmode': true,
};

const connect = url => new Promise((res, rej) => {
  const ws = new WebSocket(url);
  ws.onopen = () => res(ws);
  ws.onerror = () => rej(new Error('websocket error'));
});

/* Now and then a start leaves the first tab without an id for good; a fresh start cures it. */
export async function launchFirefox(opts = {}) {
  const exe = browserPath('Firefox');
  let last;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try { return await launchOnce(exe, opts); } catch (err) { last = err; await sleep(1500); }
  }
  throw last;
}

/* Start Firefox on the page under test: started on about:blank it keeps focus in its address
   bar, and then no key press reaches the page. */
async function launchOnce(exe, { port = 9444, startUrl = 'about:blank' }) {
  const profileDir = join(workDir, 'firefox-profile');
  await rm(profileDir, { recursive: true, force: true });
  await mkdir(profileDir, { recursive: true });
  await writeFile(join(profileDir, 'user.js'),
    Object.entries(PREFS).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));

  const proc = spawn(exe, ['-headless', '-no-remote', '-wait-for-browser', '-profile', profileDir,
    '--remote-debugging-port', String(port), startUrl], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', d => { stderr += d; });

  let ws;
  for (let i = 0; i < 160 && !ws; i++) {
    if (proc.exitCode !== null) break;
    try { ws = await connect(`ws://127.0.0.1:${port}/session`); } catch { await sleep(250); }
  }
  /* on Windows the process started here is a launcher for the browser itself, so the whole
     process tree has to go */
  const kill = () => new Promise(r => {
    if (proc.exitCode !== null) return r();
    if (process.platform === 'win32') execFile('taskkill', ['/PID', String(proc.pid), '/T', '/F'], () => r());
    else { proc.kill('SIGKILL'); r(); }
  });
  if (!ws) { await kill(); throw new Error('BiDi endpoint did not come up. stderr: ' + stderr.slice(-800)); }

  let seq = 0;
  const pending = new Map();
  const logs = [];                       // log.entryAdded events (console + JS errors)
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.type === 'event') {
      if (m.method === 'log.entryAdded') logs.push({ level: m.params.level, type: m.params.type, text: m.params.text });
      return;
    }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.type === 'success' ? p.res(m.result) : p.rej(new Error(`${m.error}: ${m.message}`));
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const session = await send('session.new', { capabilities: {} });
  await send('session.subscribe', { events: ['log.entryAdded'] });
  /* right after start-up the first tab can be listed before it has an id */
  let context = null, tree;
  for (let i = 0; i < 64 && !context; i++) {
    tree = await send('browsingContext.getTree', {});
    context = tree.contexts.find(c => c.context)?.context ?? null;
    if (!context) await sleep(125);
  }
  if (!context) { await kill(); throw new Error('no tab to drive: ' + JSON.stringify(tree).slice(0, 300)); }

  /* body is the inside of an async function running in the page; its return value comes back */
  const evaluate = async body => {
    const r = await send('script.evaluate', {
      expression: `(async () => { ${body} })().then(v => JSON.stringify(v === undefined ? null : v))`,
      target: { context }, awaitPromise: true, resultOwnership: 'none',
    });
    if (r.type !== 'success') throw new Error('page exception: ' + (r.exceptionDetails?.text ?? JSON.stringify(r).slice(0, 400)));
    return JSON.parse(r.result.value);
  };
  const waitFor = async (body, timeout = 5000, step = 100) => {
    const t0 = Date.now();
    for (;;) {
      let v = false;
      try { v = await evaluate(body); } catch {}
      if (v) return v;
      if (Date.now() - t0 > timeout) return false;
      await sleep(step);
    }
  };

  const pointer = actions => send('input.performActions',
    { context, actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }] });
  const at = (x, y, extra = {}) => ({ type: 'pointerMove', x: Math.round(x), y: Math.round(y), ...extra });
  const move = (x, y) => pointer([at(x, y)]);
  const click = (x, y) => pointer([at(x, y), { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
  const drag = (x1, y1, x2, y2, steps = 6) => pointer([
    at(x1, y1), { type: 'pointerDown', button: 0 },
    ...Array.from({ length: steps }, (_, k) =>
      at(x1 + (x2 - x1) * (k + 1) / steps, y1 + (y2 - y1) * (k + 1) / steps, { duration: 40 })),
    { type: 'pointerUp', button: 0 },
  ]);
  const keys = (...actions) => send('input.performActions', { context, actions: [{ type: 'key', id: 'kbd', actions }] });
  const press = k => keys({ type: 'keyDown', value: k }, { type: 'keyUp', value: k });
  const chord = (mod, k) => keys({ type: 'keyDown', value: mod }, { type: 'keyDown', value: k },
    { type: 'keyUp', value: k }, { type: 'keyUp', value: mod });

  const box = sel => evaluate(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null;
    const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left, top: r.top };`);
  const clickSel = async sel => {
    const b = await box(sel);
    if (!b) throw new Error('no element for ' + sel);
    await click(b.x, b.y);
    return b;
  };

  const navigate = url => send('browsingContext.navigate', { context, url, wait: 'complete' });
  const setViewport = (width, height) => send('browsingContext.setViewport', { context, viewport: { width, height } });
  const screenshot = async file => {
    const { data } = await send('browsingContext.captureScreenshot', { context });
    await writeFile(file, Buffer.from(data, 'base64'));
  };

  const close = async () => {
    try { await Promise.race([send('browser.close', {}), sleep(3000)]); } catch {}
    try { ws.close(); } catch {}
    await Promise.race([new Promise(r => proc.exitCode !== null ? r() : proc.once('exit', r)), sleep(6000)]);
    await kill();
    await rm(profileDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }).catch(() => {});
  };

  return { session, context, send, evaluate, waitFor, move, click, drag, keys, press, chord, box, clickSel,
    navigate, setViewport, screenshot, logs, close };
}
