/* Shared by the scripts in this folder: where things are, which browsers to use, and how to
   start the app for a check. */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* The published copy. A copy hosted somewhere else changes this along with og:url and og:image
   in index.html. */
export const SITE = 'https://efkopru.github.io/workforce-participation/';

export const projectDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/* Throwaway browser profiles and the screenshots a run takes go here, outside the project. */
export const workDir = join(tmpdir(), 'atlas-checks');

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/* What index.html asks for, so that no check carries its own copy of a version number. */
const indexHtml = readFileSync(join(projectDir, 'index.html'), 'utf8');
export const versionTag = indexHtml.match(/js\/main\.js\?(v=\w+)/)[1];
export const d3Version = indexHtml.match(/\/d3@([\d.]+)\//)[1];

/* Chrome and Firefox are looked for where Windows installs them. CHROME_PATH and FIREFOX_PATH
   name another program file. */
const BROWSERS = {
  Chrome: [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe'],
  Firefox: [process.env.FIREFOX_PATH, 'C:/Program Files/Mozilla Firefox/firefox.exe'],
};
export function browserPath(name) {
  const [fromEnv, usual] = BROWSERS[name];
  const exe = fromEnv || usual;
  if (!existsSync(exe)) throw new Error(`${name} was not found at ${exe}. Set ${name.toUpperCase()}_PATH to its program file.`);
  return exe;
}

/* Starts the app's own server (serve.mjs) on a port that belongs to one script, so a check
   neither depends on nor disturbs a copy you have running on port 8123. */
export async function startServer(port) {
  const proc = spawn(process.execPath, [join(projectDir, 'serve.mjs'), projectDir, String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  const firstLine = await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('the app server did not start')), 5000);
    proc.stdout.once('data', d => { clearTimeout(timer); res(String(d)); });
    proc.once('error', err => { clearTimeout(timer); rej(err); });
  });
  /* serve.mjs reports a taken port and exits; the page on that port could be anything */
  if (/already in use/.test(firstLine)) throw new Error(`port ${port} is taken. Is another check still running?`);
  return { url: `http://localhost:${port}/`, stop: () => proc.kill() };
}
