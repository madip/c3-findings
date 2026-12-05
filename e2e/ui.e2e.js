// Browser test of the search UI against the real dataset.
// Run with: npm run test:e2e   (starts its own server on a free port)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { start, configFromEnv } from '../src/server.js';

let server;
let browser;
let page;
let base;
const dialogs = [];

before(async () => {
  server = await start({ ...configFromEnv({}), port: 0 });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  page = await browser.newPage();
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    d.dismiss();
  });
});
after(async () => {
  await browser?.close();
  server?.close();
});

test('search highlights matches without diacritics and across languages', async () => {
  await page.goto(`${base}/#/?q=ookull`);
  await page.waitForSelector('#results li');
  assert.match(await page.textContent('#status'), /^17 leidu/);
  assert.equal(await page.textContent('#results li:first-child mark'), 'Öökull');

  await page.fill('#q', 'phishing');
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('otsiti ka'));
  assert.match(await page.textContent('#status'), /^124 leidu.*ongitsus/);
  assert.equal(await page.textContent('#results li:first-child mark'), 'phishing');

  // The Estonian notes are found by the English word and highlighted in Estonian.
  await page.selectOption('#sort', 'oldest');
  await page.waitForFunction(() => location.hash.includes('sort=oldest'));
  await page.waitForSelector('#results li');
  const marks = await page.$$eval('#results mark', (m) => m.map((x) => x.textContent.toLowerCase()));
  assert.ok(marks.includes('õngitsus'), marks.join(','));
});

test('type filter narrows results and is kept in the URL', async () => {
  await page.goto(`${base}/#/`);
  await page.waitForSelector('#types input[value="wallet"]');
  await page.check('#types input[value="wallet"]');
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('178 leidu'));
  assert.match(page.url(), /type=wallet/);
  const types = await page.$$eval('#results .type', (t) => [...new Set(t.map((x) => x.textContent))]);
  assert.deepEqual(types, ['rahakott']);
});

test('markup in the data stays text', async () => {
  await page.goto(`${base}/#/?q=escape`);
  await page.waitForSelector('#results li');
  assert.equal(await page.$('#results script, #results img'), null);
  assert.match(await page.textContent('#results'), /<script>alert/);
  assert.deepEqual(dialogs, []);
});

test('detail view shows source link, raw values and related records', async () => {
  await page.goto(`${base}/#/f/F-10232`);
  await page.waitForSelector('#detail h2');
  assert.equal(await page.getAttribute('#detail a[target="_blank"]', 'href'), 'https://chat.example/55715');
  assert.equal(await page.getAttribute('#detail a[target="_blank"]', 'rel'), 'noopener noreferrer');
  assert.match(await page.textContent('#detail'), /F-20000/);

  await page.goto(`${base}/#/f/F-10968`);
  await page.waitForSelector('#detail h2');
  assert.match(await page.textContent('#detail'), /link puudub/);
  assert.equal(await page.$('#detail a[href^="javascript"]'), null);
});

test('back link returns to the list and paging works', async () => {
  await page.goto(`${base}/#/`);
  await page.waitForSelector('#results li');
  await page.click('#next');
  await page.waitForFunction(() => document.querySelector('#page').textContent.startsWith('2 /'));
  await page.click('#results li:first-child a.entity');
  await page.waitForSelector('#detail h2');
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('#page').textContent.startsWith('2 /'));
});

test('no results shows the empty state, the clear button resets the search', async () => {
  await page.goto(`${base}/#/?q=zzzzqqq`);
  await page.waitForSelector('.state-empty');
  assert.match(await page.textContent('.state-empty h2'), /Tulemusi ei leitud/);
  assert.equal(await page.$$eval('#results li', (l) => l.length), 0);
  await page.click('#q-clear');
  await page.waitForSelector('#results li.result:not(.skeleton)');
  assert.equal(await page.inputValue('#q'), '');
  assert.equal(await page.$('.state-empty'), null);
});

test('short terms are not highlighted inside a wallet address', async () => {
  await page.goto(`${base}/#/?q=c2&type=wallet`);
  await page.waitForSelector('#results li.result:not(.skeleton)');
  assert.equal(await page.$$eval('#results .entity mark', (m) => m.length), 0);
  const noteMarks = await page.$$eval('#results .notes mark', (m) => m.map((x) => x.textContent));
  assert.ok(noteMarks.length > 0 && noteMarks.every((t) => t.toLowerCase() === 'c2'));
});

test('detail view shows quality issues and related records with types', async () => {
  await page.goto(`${base}/#/f/F-10748`);
  await page.waitForSelector('#detail h2');
  assert.ok(await page.$('#detail ul.quality li.issue:not(.warn)'), 'unsafe source is a red issue');
  assert.ok((await page.$$('#detail ul.related li .type')).length > 0);
});
