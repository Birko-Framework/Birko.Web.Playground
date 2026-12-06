// Birko TASK-1069 (reported by FlowerFurStudio TASK-026) — a dialog's heading came from the host's `title`, which is also
// the browser's tooltip, and every slotted child inherits it: hovering any field, button or link inside an open modal
// showed the heading ("Přihlášení" over the sign-in form). <b-modal>, <b-drawer> and <b-confirm-dialog> now read
// `heading`; `title` still sets the heading (deprecated). Checked in Chrome: with `heading` the heading renders and no
// element inside the dialog has a tooltip; `title` alone still renders the heading; `heading` wins over `title`; and the
// dialogs helpers (confirm, alert, prompt, choose, promptForm), which used to set `title`, leave no tooltip.
//
//   node build.js && node overlay-heading-check.mjs        (exit 1 on any FAIL)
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
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => ['b-modal', 'b-drawer', 'b-confirm-dialog', 'pg-dialogs'].every((t) => !!customElements.get(t)));

  // The tooltip the browser would show over `el`: the nearest title attribute on it or a flat-tree ancestor.
  await page.evaluate(() => {
    window.__tooltipOf = (el) => {
      for (let n = el; n; ) {
        if (n.nodeType === 1 && n.hasAttribute('title')) return n.getAttribute('title');
        n = n.assignedSlot ?? n.parentNode ?? null;
        if (n instanceof ShadowRoot) n = n.host;
      }
      return null;
    };
    window.__headingOf = (host) => {
      const sr = host.shadowRoot;
      return (sr.querySelector('.overlay-title, .dialog-header')?.textContent ?? '').trim();
    };
  });

  /** Mount `tag` with the given attributes and a slotted input, open it, and read what a person would see. */
  const mount = (tag, attrs) => page.evaluate(async (tag, attrs) => {
    document.getElementById('oh')?.remove();
    const el = document.createElement(tag);
    el.id = 'oh';
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (tag === 'b-drawer') el.setAttribute('modal', '');
    if (tag !== 'b-confirm-dialog') el.innerHTML = '<input id="oh-input"><a id="oh-link" href="#">link</a>';
    document.body.appendChild(el);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (tag === 'b-confirm-dialog') el.show(); else el.open();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const sr = el.shadowRoot;
    const inside = tag === 'b-confirm-dialog'
      ? [...sr.querySelectorAll('.dialog-body, b-button')]
      : [document.getElementById('oh-input'), document.getElementById('oh-link'), sr.querySelector('.close-btn')];
    const tips = inside.map((n) => window.__tooltipOf(n)).filter((t) => t !== null);
    const labelled = sr.querySelector('dialog')?.getAttribute('aria-labelledby');
    const name = labelled ? (sr.getElementById(labelled)?.textContent ?? '').trim() : '';
    const out = { heading: window.__headingOf(el), tips, name };
    if (tag === 'b-confirm-dialog') sr.querySelector('.btn-cancel')?.click(); else el.close();
    return out;
  }, tag, attrs);

  for (const tag of ['b-modal', 'b-drawer', 'b-confirm-dialog']) {
    const h = await mount(tag, { heading: 'Přihlášení' });
    check(`${tag} heading="…": the heading shows and names the dialog (${h.heading}; ${h.name})`, h.heading === 'Přihlášení' && h.name === 'Přihlášení');
    check(`${tag} heading="…": nothing inside has a tooltip (${JSON.stringify(h.tips)})`, h.tips.length === 0);
    const t = await mount(tag, { title: 'Legacy' });
    check(`${tag} title="…" (deprecated) still sets the heading (${t.heading})`, t.heading === 'Legacy');
    const both = await mount(tag, { heading: 'New', title: 'Old' });
    check(`${tag} heading wins over title (${both.heading})`, both.heading === 'New');
  }

  // The dialogs helpers set `title` on the dialog they create; they now set `heading`.
  await page.evaluate(() => { const d = document.createElement('pg-dialogs'); d.id = 'oh-dialogs'; document.body.appendChild(d); });
  for (const [label, tag] of [['confirm', 'b-confirm-dialog'], ['alert', 'b-modal'], ['prompt', 'b-modal'], ['choose', 'b-modal'], ['promptForm', 'b-modal']]) {
    const r = await page.evaluate(async (label, tag) => {
      const before = new Set(document.querySelectorAll(tag));
      [...document.querySelectorAll('#oh-dialogs b-button')].find((b) => b.textContent.trim() === label).click();
      let dlg = null;
      for (let i = 0; i < 100 && !dlg; i++) {
        await new Promise((r) => setTimeout(r, 20));
        dlg = [...document.querySelectorAll(tag)].find((d) => !before.has(d) && d.shadowRoot?.querySelector('dialog')?.open) ?? null;
      }
      if (!dlg) return { found: false };
      const out = { found: true, heading: window.__headingOf(dlg), hostTitle: dlg.getAttribute('title') };
      dlg.shadowRoot.querySelector('.btn-cancel, .close-btn')?.click();
      await new Promise((r) => setTimeout(r, 50));
      return out;
    }, label, tag);
    check(`dialogs ${label}(): its ${tag} has a heading and no title (${JSON.stringify(r)})`, r.found && r.heading !== '' && r.hostTitle === null);
  }
  check(`no page errors (${pageErrors.join(' | ')})`, pageErrors.length === 0);
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\noverlay-heading-check: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
