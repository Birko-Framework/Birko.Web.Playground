// Birko TASK-1077 (Symbio's report) — on a pinned ribbon at the large size, a tab whose large command was a split button
// (icon-only main part over its arrow) or had a menu (caret on its own line) was taller than a tab of plain large
// commands, and the content-sized panel moved the page as the person crossed tabs (Symbio: 97 against 87 px). Every
// large command now takes the tallest large shape's height, measured by the ribbon. Checked in Chrome: the panel is the
// same height on tabs with a split button, a menu and plain commands only, with the default tokens and
// with larger icon, text and spacing tokens, and hovering another tab of a pinned ribbon does not change it.
//
//   node build.js && node ribbon-large-height-check.mjs        (exit 1 on any FAIL)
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

const TABS = [
  { id: 'split', label: 'Split', groups: [{ id: 'g1', label: 'Clipboard', items: [
    { id: 'paste', label: 'Paste', icon: '📋', split: true, menu: [{ id: 'pt', label: 'Paste text' }] },
    { id: 'cut', label: 'Cut', icon: '✂' }] }] },
  { id: 'menu', label: 'Menu', groups: [{ id: 'g2', label: 'Export', items: [
    { id: 'csv', label: 'CSV', icon: '📊', menu: [{ id: 'c1', label: 'Comma' }] }] }] },
  { id: 'plain', label: 'Plain', groups: [{ id: 'g3', label: 'Order', items: [
    { id: 'save', label: 'Save', icon: '💾' }, { id: 'send', label: 'Send', icon: '📤' }] }] },
  { id: 'mixed', label: 'Mixed', groups: [{ id: 'g4', label: 'Edit', items: [
    { id: 'big', label: 'Big', icon: '🧾', size: 'large' },
    { id: 's1', label: 'One', icon: '1️⃣', size: 'medium' }, { id: 's2', label: 'Two', icon: '2️⃣', size: 'medium' }] }] },
];

const browser = await launchBrowser({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => !!customElements.get('b-ribbon'));

  /** Mounts a pinned large ribbon with the given token overrides and returns each tab's panel height. */
  const heights = (tokens) => page.evaluate(async ({ tabs, tokens }) => {
    document.getElementById('lh-host')?.remove();
    const host = document.createElement('div');
    host.id = 'lh-host';
    host.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;background:var(--b-bg);width:1100px';
    host.innerHTML = '<b-ribbon id="lh" expanded pinned preferred-group-size="large" style="width:1100px"></b-ribbon>';
    // A ceiling well above any of these panels: one that clips them all to the same height would pass vacuously.
    host.style.setProperty('--b-ribbon-panel-height', '20rem');
    for (const [k, v] of Object.entries(tokens)) host.style.setProperty(k, v);
    document.body.prepend(host);
    const r = document.getElementById('lh');
    r.setTabs(tabs);
    const wait = (ms) => new Promise((res) => setTimeout(res, ms));
    const out = {};
    for (const t of tabs) {
      r.setAttribute('active', t.id);
      await wait(350);
      out[t.id] = Math.round(r.shadowRoot.querySelector('.ribbon-panel').getBoundingClientRect().height * 10) / 10;
    }
    return out;
  }, { tabs: TABS, tokens });

  for (const [name, tokens] of [
    ['default tokens', {}],
    ['larger icon, text and spacing', { '--b-ribbon-icon-large': '2.5rem', '--b-text-sm': '1rem', '--b-space-xs': '0.4rem', '--b-space-2xs': '0.25rem' }],
  ]) {
    const h = await heights(tokens);
    // Large groups only: a mixed group's three medium rows are a different shape (Office makes a large command as tall
    // as three rows; this task does not), so the mixed tab is printed, not asserted.
    const values = [h.split, h.menu, h.plain];
    check(`${name}: the split, menu and plain tabs' panels are one height (${JSON.stringify(h)})`, values.every((v) => Math.abs(v - values[0]) <= 0.6));
  }

  // Hover preview on a pinned ribbon stays (the user's requirement) and no longer moves the panel.
  const hover = await page.evaluate(async () => {
    const r = document.getElementById('lh');
    r.setAttribute('active', 'plain');
    await new Promise((res) => setTimeout(res, 350));
    const panel = () => Math.round(r.shadowRoot.querySelector('.ribbon-panel').getBoundingClientRect().height * 10) / 10;
    const before = panel();
    r.shadowRoot.querySelector('.ribbon-tab[data-tab="split"]').dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    await new Promise((res) => setTimeout(res, 350));
    const previewed = r.shadowRoot.querySelector('.ribbon-split') != null;
    return { before, during: panel(), previewed };
  });
  check(`hovering a split-button tab on a pinned ribbon previews it (${hover.previewed}) at the same height (${hover.before} → ${hover.during})`,
    hover.previewed && Math.abs(hover.before - hover.during) <= 0.6);

  check(`no page errors (${pageErrors.join(' | ') || 'none'})`, pageErrors.length === 0);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nribbon-large-height-check: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
