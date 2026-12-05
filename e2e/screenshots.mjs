// Regenerates the README screenshots against the real dataset.
// Usage: npm run screenshots   (writes docs/screenshots/*.png)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { start, configFromEnv } from '../src/server.js';

const out = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
mkdirSync(out, { recursive: true });

const server = await start({ ...configFromEnv({}), port: 0 });
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();

async function shoot(context, hash, file, { wait = '#results li.result:not(.skeleton)', fullPage = false } = {}) {
  const page = await browser.newPage(context);
  await page.goto(`${base}/${hash}`);
  await page.waitForSelector(wait);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}${file}`, fullPage });
  await page.close();
}

const desktop = { viewport: { width: 1200, height: 820 }, deviceScaleFactor: 2 };
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

await shoot(desktop, '#/?q=phishing', 'search.png');
await shoot(desktop, '#/f/F-10748', 'detail.png', { wait: '#detail h2', fullPage: true });
await shoot({ ...desktop, colorScheme: 'dark' }, '#/?q=198.51.100.2', 'dark.png');
await shoot(phone, '#/?q=rahakott%20c2', 'mobile.png');
await shoot(desktop, '#/?q=zzzzqqq', 'empty.png', { wait: '.state-empty' });

await browser.close();
server.close();
console.log(`screenshots written to ${out}`);
