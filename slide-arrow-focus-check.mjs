// Birko TASK-1115 — the user heard Narrator read the page title again while paging a b-gallery with its arrows: the
// press that reached the last (or first) photo set the arrow `disabled`, a disabled button loses focus, focus fell to
// <body>, and the screen reader started over. An arrow at its end is now aria-disabled and keeps focus. Per engine, with
// real keys and real clicks, for b-gallery's main arrows, its thumbnail strip's ‹ ›, and b-carousel (no loop):
//   - focus stays on the arrow pressed, all the way to the end and back;
//   - the arrow at its end is aria-disabled="true" (read as unavailable) and NOT disabled.
//
//   node build.js && node slide-arrow-focus-check.mjs        (exit 1 on any FAIL)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, normalize, resolve, sep } from 'node:path';
import { launchBrowser } from './launch-browser.mjs';

const ROOT = 'wwwroot';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.json': 'application/json' };
const server = http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p === '/') p = '/index.html';
    const file = resolve(ROOT, '.' + normalize(p));
    if (!file.startsWith(resolve(ROOT) + sep)) throw new Error('outside wwwroot');
    const buf = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' });
    res.end(buf);
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise((r) => server.listen(0, r));
const url = `http://127.0.0.1:${server.address().port}/`;


const results = [];
const check = (name, ok) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const engine of ['chrome', 'firefox']) {
  const browser = await launchBrowser({ browser: engine, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1000, height: 900 });
    await page.goto(url, { waitUntil: 'networkidle0' });
    await page.evaluate(async () => {
      for (const c of document.body.children) c.style.display = 'none';
      const svg = (c) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="${c}"/></svg>`);
      const imgs = (n) => Array.from({ length: n }, (_, i) => `<img alt="Photo ${i + 1}" src="${svg(`hsl(${i * 30} 50% 50%)`)}">`).join('');
      const box = document.createElement('div');
      box.id = 'sa';
      box.style.cssText = 'padding:20px;display:flex;flex-direction:column;gap:24px;width:300px';
      box.innerHTML = `<button id="sa-start">start</button>
        <b-gallery id="sa-gallery" label="Photos">${imgs(3)}</b-gallery>
        <b-gallery id="sa-strip" label="Many photos" style="--b-gallery-thumb-size:5rem">${imgs(14)}</b-gallery>
        <b-carousel id="sa-carousel" label="Slides"><div>One</div><div>Two</div><div>Three</div></b-carousel>`;
      document.body.prepend(box);
      await new Promise((r) => setTimeout(r, 500));
    });
    // Where focus is, inside a host, and the state of a button.
    const state = (host, sel) => page.evaluate((host, sel) => {
      const h = document.getElementById(host);
      const b = h.shadowRoot.querySelector(sel);
      const a = h.shadowRoot.activeElement;
      return { focusOn: document.activeElement === h && a === b, focused: document.activeElement === h ? (a ? `${a.tagName.toLowerCase()}.${[...a.classList].join('.')}` : 'host') : `outside: ${document.activeElement?.tagName.toLowerCase()}`,
        aria: b?.getAttribute('aria-disabled') === 'true', disabled: !!b?.disabled, hidden: !b || b.hidden || b.offsetWidth === 0 };
    }, host, sel);
    const focusBtn = (host, sel) => page.evaluate((host, sel) => document.getElementById(host).shadowRoot.querySelector(sel).focus(), host, sel);
    const centre = (host, sel) => page.evaluate((host, sel) => { const r = document.getElementById(host).shadowRoot.querySelector(sel).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, host, sel);

    // Press `sel` `n` times (keyboard Enter, or a mouse click), then once more at the end; focus must never leave it.
    const pressThrough = async (label, host, sel, n, how) => {
      await focusBtn(host, sel);
      let lost = '';
      for (let i = 0; i <= n; i++) {
        if (how === 'key') await page.keyboard.press('Enter');
        else { const c = await centre(host, sel); await page.mouse.click(c.x, c.y); }
        await sleep(450);
        const s = await state(host, sel);
        if (!s.focusOn && !lost) lost = `after press ${i + 1}: ${s.focused}`;
      }
      const s = await state(host, sel);
      check(`${engine}: ${label} by ${how === 'key' ? 'Enter' : 'click'}: focus stays on the arrow to the end${lost ? ` (lost ${lost})` : ''}`, !lost && s.focusOn);
      check(`${engine}: ${label}: at its end it is aria-disabled, not disabled (aria ${s.aria}, disabled ${s.disabled})`, s.aria && !s.disabled && !s.hidden);
    };

    await pressThrough('b-gallery Next image', 'sa-gallery', '.arrow.next.main', 3, 'key');
    await pressThrough('b-gallery Previous image', 'sa-gallery', '.arrow.prev.main', 3, 'click');
    await pressThrough('b-carousel next', 'sa-carousel', '.next', 3, 'click');
    await pressThrough('b-carousel previous', 'sa-carousel', '.prev', 3, 'key');

    const strip = await state('sa-strip', '.strip-next');
    check(`${engine}: precondition: the 14-photo strip overflows and shows its ‹ › (hidden ${strip.hidden})`, !strip.hidden);
    if (!strip.hidden) {
      await pressThrough('b-gallery strip ›', 'sa-strip', '.strip-next', 8, 'key');
      await pressThrough('b-gallery strip ‹', 'sa-strip', '.strip-prev', 8, 'click');
    }
  } finally {
    await browser.close();
  }
}
server.close();

const failed = results.filter((r) => !r.ok);
console.log(`slide-arrow-focus-check: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
