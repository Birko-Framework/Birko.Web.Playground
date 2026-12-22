// Birko TASK-602 — a page with unsaved input asks before it is left, with the app's own dialog, and a clean page does not.
// Found by Reps (its TASK-151): twelve edit forms lost typed input to a tap on the bottom nav or a back gesture. A real
// Playwright over the real Router, FormBaseline / guardUnsavedChanges and confirmDiscard, one row per acceptance case:
//
//   node leave-guard-check.mjs        (exit 1 on any FAIL; no build needed)
//
// Playwright comes from the Reps ui-e2e suite, as in testing-smoke-check.mjs (BIRKO_PLAYWRIGHT overrides). Core and
// Components are bundled from the Birko\Web checkout under test (BIRKO_WEB_SRC overrides).
import http from 'node:http';
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { resolveBirkoWeb, birkoAliases } from './birko-src.mjs';

const PLAYWRIGHT = resolve(
  process.env.BIRKO_PLAYWRIGHT
    ?? '../../Consumers/WorkoutTracker/Reps.Web/tests/ui-e2e/node_modules/playwright/index.mjs',
);
if (!existsSync(PLAYWRIGHT)) {
  console.error(`Cannot find Playwright (${PLAYWRIGHT}). Set BIRKO_PLAYWRIGHT.`);
  process.exit(1);
}
const { chromium } = await import(pathToFileURL(PLAYWRIGHT).href);

const src = resolveBirkoWeb();
const dir = mkdtempSync(join(tmpdir(), 'birko-leave-guard-'));
writeFileSync(join(dir, 'page.ts'), `
import 'birko-web-components';
import { define } from 'birko-web-core';
import { Router, FormBaseline, guardUnsavedChanges } from 'birko-web-core/router';
import { confirmDiscard } from 'birko-web-components/dialogs';
import { BMobileAppShell } from 'birko-web-shell';

// The bottom nav of the Reps report: its highlight must stay on the form's tab after a refused tap.
class TestShell extends BMobileAppShell {
  protected get brandName() { return 'T'; }
  protected get surfaces() {
    return [{ id: 'form', route: '/form', label: 'Form' }, { id: 'other', route: '/other', label: 'Other' },
      { id: 'third', route: '/third', label: 'Third' }];
  }
  protected getUserName() { return ''; }
  protected t(key: string) { return key; }
  protected onSignOut() {}
}
define('t-shell', TestShell);

let dispose: (() => void) | null = null;
let formRenders = 0;
const formPage = (): HTMLElement => {
  formRenders++;
  const el = document.createElement('div');
  el.innerHTML = '<input id="name"><button id="save">Save</button><a id="to-other" href="#/other">other</a>'
    + '<a id="to-third" href="#/third">third</a>';
  const input = el.querySelector('input') as HTMLInputElement;
  const read = () => ({ name: input.value });
  const baseline = new FormBaseline(read());
  el.querySelector('#save')!.addEventListener('click', () => baseline.reset(read()));
  dispose?.();
  dispose = guardUnsavedChanges(router, { isDirty: () => baseline.isDirty(read()), confirmLeave: () => confirmDiscard() });
  return el;
};
const otherPage = (): HTMLElement => {
  dispose?.();
  dispose = null;
  const el = document.createElement('div');
  el.innerHTML = '<p id="other-page">Other</p><a id="to-form" href="#/form">form</a>';
  return el;
};
const thirdPage = (): HTMLElement => {
  dispose?.();
  dispose = null;
  const el = document.createElement('div');
  el.innerHTML = '<p id="third-page">Third</p>';
  return el;
};
const router = new Router([{ path: '/form', component: formPage }, { path: '/other', component: otherPage },
  { path: '/third', component: thirdPage }], '#outlet');
(window as any).formRenders = () => formRenders;
(window as any).nav = (p: string) => router.navigate(p);
router.resolve();
(window as any).ready = true;
`);
const jsOut = join(dir, 'page.js');
await build({
  entryPoints: [join(dir, 'page.ts')], bundle: true, format: 'esm', platform: 'browser', outfile: jsOut,
  alias: birkoAliases(src), loader: { '.ts': 'ts', '.css': 'text' }, logLevel: 'silent',
});
const js = readFileSync(jsOut, 'utf8');
const html = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<t-shell><div id="outlet"></div></t-shell><script type="module" src="/page.js"></script></body></html>`;
const server = http.createServer((req, res) => {
  if (req.url === '/page.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(js); return; }
  if (req.url === '/' || req.url?.startsWith('/?')) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html); return; }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
};

const browser = await chromium.launch();
const pageErrors = [];

/** A fresh page on #/form (after #/other when `fromOther`, so the back button has somewhere to go). */
async function open(fromOther = false) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(base + (fromOther ? '#/other' : '#/form'));
  await page.waitForFunction(() => window.ready === true);
  if (fromOther) {
    await page.locator('#to-form').click();
    await page.locator('#name').waitFor();
  }
  return page;
}
const hash = (page) => page.evaluate(() => location.hash);
const keep = (page) => page.getByRole('button', { name: 'Keep editing' });
const discard = (page) => page.getByRole('button', { name: 'Discard' });
const dialogShown = async (page) => {
  try { await keep(page).waitFor({ state: 'visible', timeout: 1500 }); return true; } catch { return false; }
};
const settle = (page) => page.waitForTimeout(300);

// 1. Typed, then an in-app link: one prompt; Keep editing stays with the input intact and the page not re-rendered.
{
  const page = await open();
  await page.locator('#name').fill('Squat');
  await page.locator('#to-other').click();
  check('dirty + link: the app dialog asks', await dialogShown(page));
  await keep(page).click();
  await settle(page);
  check('Keep editing: still on the form', (await hash(page)) === '#/form', await hash(page));
  check('Keep editing: the typed value is intact', (await page.locator('#name').inputValue()) === 'Squat');
  check('Keep editing: the page was not re-rendered', (await page.evaluate(() => window.formRenders())) === 1);
  await page.locator('#to-other').click();
  check('dirty + link again: asks again', await dialogShown(page));
  await discard(page).click();
  await page.locator('#other-page').waitFor({ timeout: 3000 }).catch(() => {});
  check('Discard: leaves to the link target', (await hash(page)) === '#/other' && await page.locator('#other-page').isVisible());
  await page.close();
}

// 2. Untouched, and typed-then-reverted: no prompt.
for (const [name, act] of [
  ['untouched', async () => {}],
  ['typed then reverted by hand', async (page) => { await page.locator('#name').fill('x'); await page.locator('#name').fill(''); }],
]) {
  const page = await open();
  await act(page);
  await page.locator('#to-other').click();
  check(`${name}: leaves with no prompt`, !(await dialogShown(page)) && (await hash(page)) === '#/other');
  await page.close();
}

// 3. Saved, then leave: no prompt (the save is the new baseline).
{
  const page = await open();
  await page.locator('#name').fill('Bench');
  await page.locator('#save').click();
  await page.locator('#to-other').click();
  check('saved then leave: no prompt', !(await dialogShown(page)) && (await hash(page)) === '#/other');
  await page.close();
}

// 4. The back button (the iOS back-swipe is the same history step) and a programmatic navigate() ask too.
{
  const page = await open(true);
  await page.locator('#name').fill('Deadlift');
  await page.goBack({ waitUntil: 'commit' }).catch(() => {});
  check('dirty + back: the app dialog asks', await dialogShown(page));
  await keep(page).click();
  await settle(page);
  check('back + Keep editing: still on the form with the input', (await hash(page)) === '#/form'
    && (await page.locator('#name').inputValue()) === 'Deadlift');
  await page.evaluate(() => window.nav('/other'));
  check('dirty + navigate(): asks', await dialogShown(page));
  await discard(page).click();
  await settle(page);
  check('navigate() + Discard: leaves', (await hash(page)) === '#/other');
  await page.close();
}

// 4b. Reps' phone pass (TASK-151): no dead back press after a refusal, and the bottom nav keeps the form's tab lit.
const press = (loc) => loc.click({ timeout: 3000 }).catch(() => {});   // a red run reports every row instead of stopping
const navItem = (page, id) => page.locator(`t-shell .mobile-navitem[data-surface="${id}"]`);
const lit = (page) => page.evaluate(() => [...document.querySelector('t-shell').shadowRoot
  .querySelectorAll('.mobile-navitem.active')].map((a) => a.dataset.surface).join(','));
{
  // other -> form, type, refuse a link to third: the next back press asks, and Discard lands on other.
  const page = await open(true);
  await page.locator('#name').fill('Press');
  await page.locator('#to-third').click();
  check('refused link: asks', await dialogShown(page));
  await press(keep(page));
  await settle(page);
  check(`refused link: still on the form (${await hash(page)})`, (await hash(page)) === '#/form');
  await page.goBack({ waitUntil: 'commit' }).catch(() => {});
  check('after a refused link, the next back press asks (not a dead press)', await dialogShown(page));
  await press(discard(page));
  await settle(page);
  check(`…and Discard lands on the page before the form (${await hash(page)})`,
    (await hash(page)) === '#/other' && await page.locator('#other-page').isVisible());
  await page.close();
}
{
  // other -> form, type, refuse back twice: each press asks; Discard then lands on other, and forward returns.
  const page = await open(true);
  await page.locator('#name').fill('Pull');
  await page.goBack({ waitUntil: 'commit' }).catch(() => {});
  check('back: asks', await dialogShown(page));
  await press(keep(page));
  await settle(page);
  await page.goBack({ waitUntil: 'commit' }).catch(() => {});
  check('after a refused back, the next back press asks again (not a dead press)', await dialogShown(page));
  await press(discard(page));
  await settle(page);
  check(`…and Discard lands on other (${await hash(page)})`, (await hash(page)) === '#/other');
  await page.goForward({ waitUntil: 'commit' }).catch(() => {});
  await settle(page);
  check(`forward then returns to the form (${await hash(page)})`, (await hash(page)) === '#/form');
  await page.close();
}
{
  // The shell's bottom nav: a refused tap keeps the form's tab lit, a confirmed one moves it.
  const page = await open();
  await settle(page);
  check(`the form's tab is lit (${await lit(page)})`, (await lit(page)) === 'form');
  await page.locator('#name').fill('Row');
  await navItem(page, 'third').click();
  check('dirty + bottom-nav tap: asks', await dialogShown(page));
  await press(keep(page));
  await settle(page);
  check(`refused tap: the form's tab is still lit (${await lit(page)})`, (await lit(page)) === 'form');
  await navItem(page, 'third').click();
  await dialogShown(page);
  await press(discard(page));
  await page.locator('#third-page').waitFor({ timeout: 3000 }).catch(() => {});
  check(`confirmed tap: the third tab is lit (${await lit(page)})`, (await lit(page)) === 'third');
  await page.close();
}
{
  // A refused navigate() is asked before anything changes: no history entry is added.
  const page = await open();
  await page.locator('#name').fill('Curl');
  const before = await page.evaluate(() => history.length);
  await page.evaluate(() => window.nav('/third'));
  await dialogShown(page);
  await press(keep(page));
  await settle(page);
  const after = await page.evaluate(() => history.length);
  check(`refused navigate(): no history entry added (${before} -> ${after}), still on the form`,
    after === before && (await hash(page)) === '#/form');
  await page.close();
}

// 5. A reload or tab close of a dirty form: the browser's own warning (beforeunload); a clean one: none.
for (const [name, dirty] of [['dirty', true], ['clean', false]]) {
  const page = await open();
  if (dirty) await page.locator('#name').fill('Row');
  await page.locator('#name').click(); // a user gesture, which Chromium requires before it shows beforeunload
  let asked = false;
  page.on('dialog', async (d) => { if (d.type() === 'beforeunload') asked = true; await d.dismiss(); });
  // Leaving the document (a reload or a typed address does the same). close({ runBeforeUnload }) raises no dialog
  // event in this Playwright (measured), a navigation does; a dismissed warning aborts it.
  await page.goto('about:blank').catch(() => {});
  check(`${name} form left: browser warning ${dirty ? 'shown' : 'not shown'}`, asked === dirty, `asked=${asked}`);
  await page.close();
}

check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
await browser.close();
server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
