// Birko TASK-466 — an invalid b-* control in a raw <form> with a real submit button, in Chrome and Firefox. Both engines
// refuse the submit (that half always worked and must keep working). Before, Firefox could not focus the control to show
// its validation bubble: it logged "The invalid form control with name='…' is not focusable" and the form just did
// nothing. A form control now makes its host focusable for the moment of validation (the `invalid` event), so Firefox
// reaches the anchor passed to setValidity. Checked per engine, on real clicks, for controls whose anchor is the first
// focusable element and for ones where it is not (a stepper's minus button, a chip's remove button, a colour swatch come
// first; review of TASK-466):
//   - the submit handler never runs;
//   - nothing is logged about a control that is not focusable;
//   - focus lands on the control's own anchor (formAnchor()), where the bubble points;
//   - no tabindex is left on the host afterwards, so nothing outside validation changes;
// and, outside validation, a click on b-markdown-editor's preview does not move focus to another of its elements.
//
//   node build.js && node form-validation-focus-check.mjs        (exit 1 on any FAIL)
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

for (const engine of ['chrome', 'firefox']) {
  const browser = await launchBrowser({ browser: engine, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(url, { waitUntil: 'networkidle0' });
    await page.evaluate(() => customElements.whenDefined('b-input'));

    await page.evaluate(() => Promise.all(['b-qty-stepper', 'b-tag-input', 'b-color-picker', 'b-markdown-editor', 'b-multi-select',
      'b-country-select', 'b-rating', 'b-sortable-picker', 'b-date-range-picker'].map((t) => customElements.whenDefined(t))));
    for (const [label, control] of [
      ['a required b-input', '<b-input name="title" required label="Title"></b-input>'],
      ['a b-input under its min', '<b-input name="qty" type="number" min="5" value="2" label="Quantity"></b-input>'],
      ['a b-qty-stepper (its minus button comes first)', '<b-qty-stepper name="n" value="1" error="Pick at least two"></b-qty-stepper>'],
      ['a b-tag-input with a chip (the chip comes first)', '<b-tag-input name="tags" value="alpha" error="Too few tags"></b-tag-input>'],
      ['a b-color-picker (its swatch comes first)', '<b-color-picker name="c" value="#336699" error="Pick another colour"></b-color-picker>'],
      ['a b-multi-select', '<b-multi-select name="m" error="Pick one"></b-multi-select>'],
      ['a b-country-select', '<b-country-select name="cc" error="Pick a country"></b-country-select>'],
      ['a b-rating', '<b-rating name="r" error="Rate it"></b-rating>'],
      ['a b-sortable-picker', '<b-sortable-picker name="sp" error="Pick some"></b-sortable-picker>'],
      ['a b-date-range-picker', '<b-date-range-picker name="dr" error="Pick a range"></b-date-range-picker>'],
    ]) {
      errors.length = 0;
      await page.evaluate((control) => {
        document.getElementById('fv')?.remove();
        const host = document.createElement('div');
        host.id = 'fv';
        host.style.cssText = 'position:fixed;top:20px;left:20px;z-index:99999;padding:20px;background:var(--b-bg)';
        host.innerHTML = `<form id="fv-form">${control}<button id="fv-save" type="submit">Save</button></form>`;
        window.__submitted = false;
        host.querySelector('form').addEventListener('submit', (e) => { window.__submitted = true; e.preventDefault(); });
        document.body.appendChild(host);
      }, control);
      await new Promise((r) => setTimeout(r, 150));
      await page.click('#fv-save');
      await new Promise((r) => setTimeout(r, 400));
      const r = await page.evaluate(() => {
        const control = document.querySelector('#fv-form > :first-child');
        let el = document.activeElement;
        const host = el?.tagName.toLowerCase();
        while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
        const anchor = control.formAnchor?.();
        const describe = (n) => n ? n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (n.className ? '.' + String(n.className).split(' ')[0] : '') : 'none';
        return { submitted: window.__submitted, host, onAnchor: !!anchor && el === anchor, focused: describe(el), anchor: describe(anchor) };
      });
      // Focus leaves the control (to the Save button); the host must not stay focusable once it has.
      await page.evaluate(() => document.getElementById('fv-save').focus());
      await new Promise((res) => setTimeout(res, 100));
      r.tabindexLeft = await page.evaluate(() => document.querySelector('#fv-form > :first-child').getAttribute('tabindex'));
      const notFocusable = errors.filter((e) => /not focusable/.test(e));
      check(`${engine}: ${label} — the submit is refused`, r.submitted === false);
      check(`${engine}: ${label} — nothing logged about a control that is not focusable${notFocusable.length ? ` (${notFocusable[0]})` : ''}`, notFocusable.length === 0);
      check(`${engine}: ${label} — focus lands on its anchor (${r.focused}; anchor ${r.anchor})`, r.onAnchor);
      check(`${engine}: ${label} — no tabindex is left on the host (${r.tabindexLeft})`, r.tabindexLeft === null);
    }

    // Outside validation nothing changes: a click on b-markdown-editor's preview leaves focus in its textarea.
    const md = await page.evaluate(async () => {
      document.getElementById('fv')?.remove();
      const host = document.createElement('div');
      host.id = 'fv';
      host.style.cssText = 'position:fixed;top:20px;left:20px;z-index:99999;width:640px;padding:20px;background:var(--b-bg)';
      host.innerHTML = '<b-markdown-editor id="fv-md" mode="split" value="# Hi"></b-markdown-editor>';
      document.body.appendChild(host);
      await new Promise((r) => setTimeout(r, 150));
      const ed = document.getElementById('fv-md');
      ed.shadowRoot.querySelector('textarea').focus();
      const p = ed.shadowRoot.querySelector('.preview-content').getBoundingClientRect();
      return { x: p.x + p.width / 2, y: p.y + Math.min(10, p.height / 2), found: p.width > 0 };
    });
    if (md.found) await page.mouse.click(md.x, md.y);
    await new Promise((r) => setTimeout(r, 200));
    const still = await page.evaluate(() => {
      const ed = document.getElementById('fv-md');
      return ed.shadowRoot.activeElement?.tagName.toLowerCase() ?? 'none';
    });
    // As on main: a click on non-focusable content takes focus off the textarea and gives it to nothing. What must not
    // happen is focus jumping to ANOTHER element of the control (the Bold button), as delegatesFocus made it.
    check(`${engine}: a click on b-markdown-editor's preview does not move focus to another of its elements (${still})`, md.found && (still === 'none' || still === 'textarea'));
  } finally {
    await browser.close();
  }
}
server.close();

const failed = results.filter((r) => !r.ok);
console.log(`form-validation-focus-check: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
