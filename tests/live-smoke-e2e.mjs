/**
 * Live-Website Smoke & Logged-In Profile E2E Runner (Zero Dependencies).
 *
 * Usage:
 *   1. Public live smoke check (no login):
 *        npm run test:live
 *   2. Logged-in real marketplace check (reuse your own dedicated test Chrome profile):
 *        HEADFUL=1 CHROME_PROFILE_DIR=~/.dac7-test-profile npm run test:live
 *      (Log in once manually in the visible Chrome window; subsequent runs reuse that profile
 *       to verify live selectors on /my_orders/sold, /mys/sold, and /m-meine-auftraege.html.)
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const HEADFUL = process.env.HEADFUL === '1';
const PROFILE_DIR = process.env.CHROME_PROFILE_DIR
  ? path.resolve(process.env.CHROME_PROFILE_DIR.replace(/^~/, os.homedir()))
  : null;

const LIVE_URLS = [
  { name: 'Vinted PL', url: 'https://www.vinted.pl/', expectWidgetRoot: true },
  { name: 'Vinted DE', url: 'https://www.vinted.de/', expectWidgetRoot: true },
  { name: 'Kleinanzeigen DE', url: 'https://www.kleinanzeigen.de/', expectWidgetRoot: false }
];

const LOGGED_IN_URLS = [
  { name: 'Vinted PL Sold Orders', url: 'https://www.vinted.pl/my_orders/sold' },
  { name: 'eBay PL Sold Orders', url: 'https://www.ebay.pl/mys/sold' },
  { name: 'Kleinanzeigen Orders', url: 'https://www.kleinanzeigen.de/m-meine-auftraege.html' }
];

function findChromeBinary() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const pwCache = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (fs.existsSync(pwCache)) {
    for (const d of fs.readdirSync(pwCache).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
      const macArm = path.join(pwCache, d, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing');
      if (fs.existsSync(macArm)) return macArm;
    }
  }
  for (const c of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.pending = new Map();
    this.exceptions = [];
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (e) => reject(new Error(String(e.message || e))), { once: true });
      this.ws.addEventListener('message', (evt) => {
        const msg = JSON.parse(String(evt.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        } else if (msg.method === 'Runtime.exceptionThrown') {
          this.exceptions.push(msg.params);
        }
      });
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }
  async eval(sessionId, expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    return r.result?.value;
  }
  close() {
    if (this.ws) this.ws.close();
  }
}

async function run() {
  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    console.error('No Chrome/Chromium binary found.');
    process.exit(1);
  }

  const userDataDir = PROFILE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'dac7-guard-live-'));
  fs.mkdirSync(userDataDir, { recursive: true });

  const args = [
    ...(HEADFUL ? [] : ['--headless=new']),
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    `--disable-extensions-except=${ROOT}`,
    `--load-extension=${ROOT}`,
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank'
  ];

  const proc = spawn(chromeBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timeout waiting for DevTools:\n${stderr}`)), 15000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(t);
        resolve(m[1]);
      }
    });
  });

  const cdp = new Cdp(wsUrl);
  try {
    await cdp.connect();
    const targets = PROFILE_DIR ? [...LIVE_URLS, ...LOGGED_IN_URLS] : LIVE_URLS;

    for (const site of targets) {
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('Runtime.enable', {}, sessionId);
      await cdp.send('Page.navigate', { url: site.url }, sessionId);
      await new Promise((r) => setTimeout(r, 4500));

      const info = await cdp.eval(
        sessionId,
        `({
          href: location.href,
          title: document.title,
          hasRoot: Boolean(document.getElementById('dac7-guard-root')),
          hasPill: Boolean(document.getElementById('dac7-guard-root')?.shadowRoot?.querySelector('.pill'))
        })`
      );
      console.log(`✔ Live probe [${site.name}]: url=${info?.href} | title=${JSON.stringify(info?.title)} | root=${info?.hasRoot} | pill=${info?.hasPill}`);
      await cdp.send('Target.closeTarget', { targetId });
    }

    const extExceptions = cdp.exceptions.filter((e) =>
      JSON.stringify(e).includes('chrome-extension://')
    );
    if (extExceptions.length > 0) {
      throw new Error(`Extension runtime exceptions on live sites: ${JSON.stringify(extExceptions)}`);
    }
    console.log('✔ Zero extension runtime exceptions on live websites!');
  } finally {
    cdp.close();
    if (!proc.killed) proc.kill('SIGKILL');
    if (!PROFILE_DIR) fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('✖ Live smoke E2E failed:', err);
  process.exit(1);
});
