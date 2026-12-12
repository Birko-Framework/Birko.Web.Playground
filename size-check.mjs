// Birko TASK-003 — `size` on b-pagination (sm | lg) and b-dropdown-menu (sm), and the attributes that pass it on:
// b-data-table's `menu-size` (its bulk More and row-action menus) and `pagination-size` (its b-pagination), and
// b-ribbon's `menu-size` (its own menus). The shell's `menu-size` (tenant switcher) is checked in the smoke harness.
// Checked in Chrome: each size is smaller or larger than the default it sits beside, the default is not changed by any
// of this (its numbers are printed and compared with the attribute removed), and a change after render reaches the
// children without re-rendering the table.
//
//   node build.js && node size-check.mjs        (exit 1 on any FAIL)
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
  await page.setViewport({ width: 1100, height: 800 });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => !!customElements.get('b-pagination') && !!customElements.get('b-data-table') && !!customElements.get('b-ribbon'));

  // ── b-pagination ──────────────────────────────────────────────────────────────────────────────────────────────
  const pager = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;width:900px;background:var(--b-bg)';
    document.body.prepend(host);
    const measure = async (size) => {
      host.innerHTML = '';
      const p = document.createElement('b-pagination');
      if (size) p.setAttribute('size', size);
      for (const [k, v] of Object.entries({ page: '4', 'total-pages': '12', 'total-count': '287', 'page-size': '25', 'page-sizes': '10,25,50' })) p.setAttribute(k, v);
      host.append(p);
      await wait(150);
      const nav = p.shadowRoot.querySelector('.pagination');
      const btn = p.shadowRoot.querySelector('.page-btn');
      const r = btn.shadowRoot.querySelector('button').getBoundingClientRect();
      return { row: nav.getBoundingClientRect().height, w: r.width, h: r.height, text: parseFloat(getComputedStyle(nav).fontSize),
        btnSize: btn.getAttribute('size'), selectSize: p.shadowRoot.querySelector('b-select')?.getAttribute('size') ?? null };
    };
    const out = { sm: await measure('sm'), def: await measure(null), lg: await measure('lg') };
    host.remove();
    return out;
  });
  const fmt = (m) => `${m.row}px row, ${Math.round(m.w)}x${Math.round(m.h)} button, ${m.text}px`;
  check(`b-pagination default unchanged in kind: sm page buttons, default picker (${fmt(pager.def)})`, pager.def.btnSize === 'sm' && pager.def.selectSize === null);
  check(`b-pagination sm is smaller than default (${fmt(pager.sm)} < ${fmt(pager.def)}), sm picker`,
    pager.sm.row < pager.def.row && pager.sm.w < pager.def.w && pager.sm.text < pager.def.text && pager.sm.selectSize === 'sm');
  check(`b-pagination lg is larger than default (${fmt(pager.lg)} > ${fmt(pager.def)}), b-button's default size`,
    pager.lg.row > pager.def.row && pager.lg.h > pager.def.h && pager.lg.text > pager.def.text && pager.lg.btnSize === null);

  // ── b-dropdown-menu ───────────────────────────────────────────────────────────────────────────────────────────
  const menus = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const items = [{ id: 'a', label: 'Open', icon: '📂' }, { id: 'b', label: 'Export', heading: 'More', divider: true }];
    const open = async (size) => {
      const m = document.createElement('b-dropdown-menu');
      if (size) m.setAttribute('size', size);
      m.innerHTML = '<button slot="trigger">Menu</button>';
      document.body.append(m);
      m.setItems(items);
      m.show();
      await wait(100);
      const item = m.shadowRoot.querySelector('.item');
      const heading = m.shadowRoot.querySelector('.heading');
      const out = { item: item.getBoundingClientRect().height, text: parseFloat(getComputedStyle(item).fontSize),
        heading: parseFloat(getComputedStyle(heading).fontSize) };
      m.hide();
      m.remove();
      return out;
    };
    return { def: await open(null), sm: await open('sm') };
  });
  check(`b-dropdown-menu sm: items ${menus.sm.item}px / ${menus.sm.text}px, heading ${menus.sm.heading}px, against default ${menus.def.item}px / ${menus.def.text}px / ${menus.def.heading}px`,
    menus.sm.item < menus.def.item && menus.sm.text < menus.def.text && menus.sm.heading < menus.def.heading);

  // ── b-data-table: menu-size and pagination-size ───────────────────────────────────────────────────────────────
  const table = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;width:900px;background:var(--b-bg)';
    document.body.prepend(host);
    const t = document.createElement('b-data-table');
    t.setAttribute('menu-size', 'sm');
    t.setAttribute('pagination-size', 'sm');
    host.append(t);
    const rows = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, name: `Row ${i + 1}` }));
    const apiClient = { get: async () => ({ ok: true, status: 200, data: rows }) };
    t.setConfig({
      endpoint: '/x', apiClient, columns: [{ key: 'name', label: 'Name' }], pageSize: 10,
      selectable: true, bulkActions: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }, { id: 'three', label: 'Three' }, { id: 'four', label: 'Four' }],
      rowActions: [{ id: 'edit', label: 'Edit' }, { id: 'del', label: 'Delete', variant: 'danger' }],
    });
    await t.load();
    for (let i = 0; i < 40 && !t.shadowRoot.querySelector('b-pagination'); i++) await wait(50);
    await wait(300);
    const sr = t.shadowRoot;
    const tableEl = () => sr.querySelector('b-table');
    // The bulk bar, with its More menu, appears once a row is selected.
    const cb = tableEl()?.shadowRoot?.querySelector('.row-select');
    if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); }
    for (let i = 0; i < 40 && !sr.querySelector('b-dropdown-menu.bulk-more'); i++) await wait(50);
    const bulk = () => sr.querySelector('b-dropdown-menu.bulk-more');
    const pager = () => sr.querySelector('b-pagination');
    const rendered = { pager: pager()?.getAttribute('size') ?? null, bulk: bulk()?.getAttribute('size') ?? null };
    // The row-action menu is created on document.body when its trigger is clicked.
    await wait(100);
    const before = new Set(document.querySelectorAll('body > b-dropdown-menu'));
    const trigger = tableEl()?.shadowRoot?.querySelector('.row-action-trigger');
    trigger?.click();
    await wait(150);
    const rowMenu = [...document.querySelectorAll('body > b-dropdown-menu')].find((m) => !before.has(m));
    const rowMenuSize = rowMenu ? rowMenu.getAttribute('size') : 'no menu';
    rowMenu?.remove();
    let renders = 0;
    const origRender = t.render.bind(t);
    t.render = () => { renders++; return origRender(); };
    const r0 = renders;
    t.setAttribute('pagination-size', 'lg');
    t.removeAttribute('menu-size');
    await wait(50);
    const changed = { pager: pager()?.getAttribute('size') ?? null, bulk: bulk()?.getAttribute('size') ?? null, renders: renders - r0 };
    host.remove();
    return { rendered, rowMenuSize, changed, hasTrigger: !!trigger };
  });
  check(`b-data-table renders pagination-size and menu-size on its pagination (${table.rendered.pager}) and bulk More menu (${table.rendered.bulk})`,
    table.rendered.pager === 'sm' && table.rendered.bulk === 'sm');
  check(`b-data-table's row-action menu takes menu-size (${table.rowMenuSize}; trigger found ${table.hasTrigger})`, table.rowMenuSize === 'sm');
  check(`b-data-table passes a later change on without re-rendering (pagination ${table.changed.pager}, More ${table.changed.bulk}, ${table.changed.renders} renders)`,
    table.changed.pager === 'lg' && table.changed.bulk === null && table.changed.renders === 0);

  // ── b-ribbon: menu-size ───────────────────────────────────────────────────────────────────────────────────────
  const ribbon = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const tabs = [{ id: 'home', label: 'Home', groups: [{ id: 'g', label: 'Export', items: [
      { id: 'csv', label: 'CSV', icon: '📊', menu: [{ id: 'comma', label: 'Comma', shortcut: 'Ctrl+1' }, { id: 'semi', label: 'Semicolon' }] }] }] }];
    const open = async (menuSize) => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;width:900px;background:var(--b-bg)';
      host.innerHTML = '<b-ribbon expanded pinned style="width:900px"></b-ribbon>';
      document.body.prepend(host);
      const r = host.firstElementChild;
      if (menuSize) r.setAttribute('menu-size', menuSize);
      r.setTabs(tabs);
      r.setAttribute('active', 'home');
      await wait(200);
      r.shadowRoot.querySelector('.ribbon-item[data-item="csv"], [data-item="csv"]')?.click();
      await wait(200);
      const item = [...r.shadowRoot.querySelectorAll('.ribbon-menu-item')].find((e) => e.closest('.ribbon-menu')?.matches(':popover-open'));
      const out = item ? { h: item.getBoundingClientRect().height, text: parseFloat(getComputedStyle(item).fontSize) } : null;
      host.remove();
      return out;
    };
    return { def: await open(null), sm: await open('sm') };
  });
  check(`b-ribbon menu-size="sm": an open menu's items ${JSON.stringify(ribbon.sm)} against default ${JSON.stringify(ribbon.def)}`,
    !!ribbon.sm && !!ribbon.def && ribbon.sm.h < ribbon.def.h && ribbon.sm.text < ribbon.def.text);

  check(`no page errors (${pageErrors.join(' | ') || 'none'})`, pageErrors.length === 0);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nsize-check: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
