// Birko TASK-1070 (found by TASK-1068) — in key-tip mode a key that moves to another level (a tab's letter, a menu's
// letter, Escape out of a menu) shows the next level's badges a frame or two later. A key pressed inside that gap was
// matched against the old level's badges, and a pending level change ran even after the mode had ended, so the command
// tips came back after a click had closed the mode. Now a pending change is dropped when the mode ends or moves on, and a
// key pressed in the gap waits for the new level and acts on it, as if the person had waited.
//
// The gap is ~33 ms on a normal machine, too short to hit reliably, so `requestAnimationFrame` is slowed to 100 ms in the
// page (as TASK-1068's proof did) and each pair of keys is pressed back to back.
//
//   node build.js && node keytip-gap-check.mjs        (exit 1 on any FAIL)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { launchBrowser } from './launch-browser.mjs';

const ROOT = 'wwwroot';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.json': 'application/json' };
const server = http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p === '/') p = '/index.html';
    const buf = await readFile(join(ROOT, normalize(p)));
    res.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' });
    res.end(buf);
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise((r) => server.listen(0, r));
const url = `http://localhost:${server.address().port}/`;

const results = [];
const check = (name, ok) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

const browser = await launchBrowser({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  // Every frame 100 ms apart: the gap between a level-changing key and the next level is now 100–200 ms, wide enough
  // for two back-to-back key presses to land inside it on any machine.
  await page.evaluateOnNewDocument(() => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 100);
  });
  await page.goto(url, { waitUntil: 'networkidle0' });

  const mount = () => page.evaluate(async () => {
    document.getElementById('gap-host')?.remove();
    const host = document.createElement('div');
    host.id = 'gap-host';
    host.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;background:var(--b-bg);padding:8px';
    host.innerHTML = '<input id="gap-input"><b-ribbon id="gap-ribbon" expanded pinned style="width:900px"></b-ribbon>';
    document.body.prepend(host);
    await customElements.whenDefined('b-ribbon');
    const r = document.getElementById('gap-ribbon');
    window.__gapClicks = [];
    r.addEventListener('item-click', (e) => window.__gapClicks.push(e.detail.itemId));
    r.setTabs([
      { id: 'home', label: 'Home', keytip: 'H', groups: [{ id: 'g', label: 'Out', items: [
        { id: 'export', label: 'Export', keytip: 'E', menu: [{ id: 'comma', label: 'Comma', keytip: 'C' }, { id: 'semi', label: 'Semicolon', keytip: 'M' }] },
      ] }] },
      { id: 'data', label: 'Data', keytip: 'A', groups: [{ id: 'd', label: 'Sorting', items: [{ id: 'sort', label: 'Sort', keytip: 'S' }] }] },
    ]);
    for (let i = 0; i < 10; i++) await new Promise((res) => setTimeout(res, 100));
    document.getElementById('gap-input').focus();
  });
  const layer = () => page.evaluate(() => {
    const l = document.getElementById('gap-ribbon').shadowRoot.querySelector('.ribbon-keytips');
    return l.matches(':popover-open') ? `open:${[...l.querySelectorAll('.ribbon-keytip')].map((t) => t.textContent).sort().join('')}` : 'closed';
  });
  const menuOpen = () => page.evaluate(() => !!document.getElementById('gap-ribbon').shadowRoot.querySelector('.ribbon-menu:popover-open'));
  const clicks = () => page.evaluate(() => window.__gapClicks.join(','));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // Long enough for any pending level (two slowed frames) and its replayed keys to have run.
  const settle = () => wait(700);
  const start = async () => {
    await mount();
    await page.keyboard.down('Alt'); await page.keyboard.down('Meta'); await page.keyboard.up('Meta'); await page.keyboard.up('Alt');
    await settle();
  };
  const both = async (a, b) => { await page.keyboard.press(a); await page.keyboard.press(b); await settle(); };

  // 1. A tab's letter, then a command's letter inside the gap: the command runs (it was matched against the tab tips,
  //    found nothing and ended the mode, and then the command tips appeared anyway).
  await start();
  check(`the mode starts on the tab tips (${await layer()})`, (await layer()) === 'open:AH');
  await both('a', 's');
  check(`A then S in the gap runs Sort (${await clicks() || 'nothing'})`, (await clicks()) === 'sort');
  check(`and leaves the mode off (${await layer()})`, (await layer()) === 'closed');

  // 2. A tab's letter, then Escape inside the gap: Escape acts on the command level it was heading for, back to the tabs
  //    (it ended the mode at the tab level, and then the command tips appeared after the mode was over).
  await start();
  await both('a', 'Escape');
  check(`A then Escape in the gap goes back to the tab tips (${await layer()})`, (await layer()) === 'open:AH');
  await page.keyboard.press('Escape'); await settle();
  check(`a second Escape ends the mode (${await layer()})`, (await layer()) === 'closed');

  // 3. A tab's letter, then a click inside the gap: the click ends the mode, and the pending command tips stay away.
  await start();
  await page.keyboard.press('a');
  await page.mouse.click(600, 400);
  await settle();
  check(`A then a click in the gap leaves the mode off (${await layer()})`, (await layer()) === 'closed');
  await page.keyboard.press('s'); await settle();
  check(`and a later S is not taken as a key tip (${await clicks() || 'nothing'})`, (await clicks()) === '');

  // 4. A menu's letter, then a choice's letter inside the gap: the choice runs (it was matched against the command tips).
  await start();
  await page.keyboard.press('h'); await settle();
  check(`H shows the command tips (${await layer()})`, (await layer()) === 'open:E');
  await both('e', 'c');
  check(`E then C in the gap runs Comma (${await clicks() || 'nothing'})`, (await clicks()) === 'comma');
  check(`and leaves the mode off (${await layer()})`, (await layer()) === 'closed');

  // 5. A menu's letter, then Escape inside the gap: the menu closes and the command tips come back (Escape went back to
  //    the tab tips, and then the menu's tips appeared over them).
  await start();
  await page.keyboard.press('h'); await settle();
  await both('e', 'Escape');
  check(`E then Escape in the gap closes the menu (${await menuOpen() ? 'open' : 'closed'})`, !(await menuOpen()));
  check(`and shows the command tips (${await layer()})`, (await layer()) === 'open:E');

  // 6. Escape out of a menu, then a letter inside that gap: it acts on the command tips (it was matched against the menu).
  await start();
  await page.keyboard.press('h'); await settle();
  await page.keyboard.press('e'); await settle();
  check(`E shows the menu's tips (${await layer()})`, (await layer()) === 'open:CM');
  await both('Escape', 'e');
  check(`Escape then E in the gap opens the menu again (${await menuOpen() ? 'open' : 'closed'}, ${await layer()})`, (await menuOpen()) && (await layer()) === 'open:CM');

  check(`no page errors (${pageErrors.join(' | ') || 'none'})`, pageErrors.length === 0);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nkeytip-gap-check: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
