// Birko TASK-1079 — b-ribbon's `hover` attribute says what entering a tab with the pointer does: a space-separated list
// of `preview` (show the hovered tab's panel) and `expand` (open a collapsed ribbon that is not pinned). Absent means
// both, as before; `none` means neither, so tabs change and the ribbon opens only on click. Checked in Chrome for each
// value, on a pinned and on an unpinned ribbon, and that a click still selects a tab and opens the ribbon.
//
//   node build.js && node ribbon-hover-check.mjs        (exit 1 on any FAIL)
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
  { id: 'home', label: 'Home', groups: [{ id: 'gh', label: 'HomeGroup', items: [
    { id: 'save', label: 'Save', icon: '💾' }, { id: 'send', label: 'Send', icon: '📤' }] }] },
  { id: 'view', label: 'View', groups: [{ id: 'gv', label: 'ViewGroup', items: [
    { id: 'zoom', label: 'Zoom', icon: '🔍' }, { id: 'grid', label: 'Grid', icon: '▦' }] }] },
];

const browser = await launchBrowser({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => !!customElements.get('b-ribbon'));

  /**
   * Mounts a ribbon on `home` with the given `hover` value (null: absent), pinned or not, enters the `view` tab with the
   * pointer and reports whether the ribbon expanded and which tab's panel it shows.
   */
  const enter = (hover, pinned) => page.evaluate(async ({ tabs, hover, pinned }) => {
    document.getElementById('hv-host')?.remove();
    const host = document.createElement('div');
    host.id = 'hv-host';
    host.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;background:var(--b-bg);width:900px';
    host.innerHTML = `<b-ribbon id="hv" style="width:900px"${pinned ? ' expanded pinned' : ''}></b-ribbon>`;
    document.body.prepend(host);
    const r = document.getElementById('hv');
    if (hover !== null) r.setAttribute('hover', hover);
    r.setTabs(tabs);
    r.setAttribute('active', 'home');
    const wait = (ms) => new Promise((res) => setTimeout(res, ms));
    await wait(200);
    const shows = () => {
      const text = r.shadowRoot.querySelector('.ribbon-panel')?.textContent ?? '';
      return text.includes('ViewGroup') ? 'view' : text.includes('HomeGroup') ? 'home' : 'nothing';
    };
    r.shadowRoot.querySelector('.ribbon-tab[data-tab="view"]').dispatchEvent(new MouseEvent('mouseenter'));
    await wait(300);
    return { expanded: r.hasAttribute('expanded'), shows: shows(), active: r.getAttribute('active') };
  }, { tabs: TABS, hover, pinned });

  const cases = [
    // [hover, pinned, expected expanded, expected panel]
    [null, false, true, 'view'],
    [null, true, true, 'view'],
    ['preview expand', false, true, 'view'],
    ['none', false, false, null],
    ['none', true, true, 'home'],
    ['expand', false, true, 'home'],
    ['expand', true, true, 'home'],
    ['preview', false, false, null],
    ['preview', true, true, 'view'],
    ['  PREVIEW   Expand ', false, true, 'view'],
  ];
  for (const [hover, pinned, expanded, shows] of cases) {
    const got = await enter(hover, pinned);
    const label = `hover=${hover === null ? '(absent)' : JSON.stringify(hover)}, ${pinned ? 'pinned' : 'unpinned'}`;
    // A collapsed ribbon's panel is hidden, so what it holds is not asserted.
    const ok = got.expanded === expanded && (shows === null || got.shows === shows) && got.active === 'home';
    check(`${label}: expanded ${got.expanded}, shows ${got.shows}, active ${got.active}`, ok);
  }

  // With no hover reaction a click still selects the tab and opens the ribbon.
  const clicked = await page.evaluate(async ({ tabs }) => {
    document.getElementById('hv-host')?.remove();
    const host = document.createElement('div');
    host.id = 'hv-host';
    host.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;width:900px';
    host.innerHTML = '<b-ribbon id="hv" hover="none" style="width:900px"></b-ribbon>';
    document.body.prepend(host);
    const r = document.getElementById('hv');
    r.setTabs(tabs);
    r.setAttribute('active', 'home');
    await new Promise((res) => setTimeout(res, 200));
    r.shadowRoot.querySelector('.ribbon-tab[data-tab="view"]').click();
    await new Promise((res) => setTimeout(res, 300));
    const text = r.shadowRoot.querySelector('.ribbon-panel')?.textContent ?? '';
    return { active: r.getAttribute('active'), expanded: r.hasAttribute('expanded'), view: text.includes('ViewGroup') };
  }, { tabs: TABS });
  check(`hover="none": a click selects the tab (${clicked.active}), opens the ribbon (${clicked.expanded}) and shows it (${clicked.view})`,
    clicked.active === 'view' && clicked.expanded && clicked.view);

  check(`no page errors (${pageErrors.join(' | ') || 'none'})`, pageErrors.length === 0);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nribbon-hover-check: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
