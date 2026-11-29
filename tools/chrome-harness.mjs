/* Drives a headless Chrome over the DevTools protocol. It runs with a throwaway profile of its
   own, so a Chrome you have open is not touched. Mouse and key input sent through the Input
   domain is real browser input, not synthetic DOM events. */

import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { browserPath, sleep, workDir } from './common.mjs';

export async function launchChrome({ port, profile, width, height, flags = [] }) {
  const profileDir = join(workDir, profile);
  await mkdir(workDir, { recursive: true });
  const proc = spawn(browserPath('Chrome'), ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
    '--no-first-run', '--no-default-browser-check', ...flags, `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
  let spawnError, ws;
  proc.once('error', err => { spawnError = err; });
  const close = async () => {
    try { ws?.close(); } catch {}
    proc.kill();
    await sleep(800);
    await rm(profileDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }).catch(() => {});
  };

  try {
    let target;
    for (let i = 0; i < 80 && !target; i++) {
      if (spawnError) throw spawnError;
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page'); } catch { await sleep(250); }
    }
    if (!target) throw new Error('Chrome DevTools endpoint did not come up');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('websocket failed')); });
  } catch (err) {
    await close();
    throw err;
  }

  let seq = 0;
  const pending = new Map();
  const errors = [];                     // the page's uncaught exceptions and console errors
  ws.onmessage = e => {
    const msg = JSON.parse(e.data);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') errors.push(`${msg.params.entry.text} ${msg.params.entry.url ?? ''}`);
    const p = msg.id && pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result);
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  /* body is the inside of an async function running in the page; its return value comes back */
  const evaluate = async body => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };

  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  return { send, evaluate, errors, close };
}
