// Birko TASK-1090 (Symbio's report, 2026-12-12) — an OFF b-switch could not be seen on a white card: its only mark was
// a #f1f5f9 fill (1.07:1 on white) holding a white thumb. Now (the user's choice, option A) OFF is a 1.5px outline and a
// small thumb in the muted text colour, ON a primary track with a white thumb. Checked in Chrome, in the light and dark
// themes, on a card: the OFF outline and the OFF thumb are at least 3:1 (WCAG 1.4.11), ON is the primary colour, and a
// disabled OFF switch is faded (distinguishable from an enabled OFF one); the thumb sits inside the track in both states.
//
// Birko TASK-1092 (Symbio again): the unchecked b-checkbox and b-radio outline was --b-border, 1.23:1 on white; it is now
// the same muted colour (the user's choice A). Their unchecked outline is checked at 3:1 in both themes as well.
//
//   node build.js && node switch-contrast-check.mjs        (exit 1 on any FAIL)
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
  await page.waitForFunction(() => !!customElements.get('b-switch') && !!customElements.get('b-card') && !!customElements.get('b-checkbox') && !!customElements.get('b-radio'));

  for (const theme of ['light', 'dark']) {
    const m = await page.evaluate(async (theme) => {
      if (theme === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
      else document.documentElement.removeAttribute('data-theme');
      document.getElementById('sw-host')?.remove();
      const host = document.createElement('div');
      host.id = 'sw-host';
      host.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;width:420px';
      host.innerHTML = '<b-card><b-switch id="sw-off" label="Off"></b-switch><b-switch id="sw-on" checked label="On"></b-switch>'
        + '<b-switch id="sw-dis" disabled label="Disabled"></b-switch>'
        + '<b-checkbox id="cb-off" label="Unchecked"></b-checkbox><b-radio id="rd-off" name="r" value="a" label="Unchecked"></b-radio></b-card>';
      document.body.prepend(host);
      await new Promise((r) => setTimeout(r, 300));
      const rgb = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const lum = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
      // The surface the switch sits on: the card's own background.
      const card = host.querySelector('b-card');
      const cardBox = card.shadowRoot?.querySelector('.card, [part="card"], div') ?? card;
      const surface = rgb(getComputedStyle(cardBox).backgroundColor);
      const parts = (id) => {
        const t = document.getElementById(id).shadowRoot.querySelector('.track');
        const th = t.querySelector('.thumb');
        const ts = getComputedStyle(t);
        return { border: rgb(ts.borderTopColor), borderWidth: parseFloat(ts.borderTopWidth), fill: rgb(ts.backgroundColor),
          thumb: rgb(getComputedStyle(th).backgroundColor), opacity: parseFloat(ts.opacity) };
      };
      const off = parts('sw-off'), on = parts('sw-on'), dis = parts('sw-dis');
      const edge = (id) => rgb(getComputedStyle(document.getElementById(id).shadowRoot.querySelector('input')).borderTopColor);
      const primary = rgb(getComputedStyle(document.documentElement).getPropertyValue('--b-color-primary').trim().replace(/^#(..)(..)(..)$/, (_, a, b, c) => `rgb(${parseInt(a, 16)},${parseInt(b, 16)},${parseInt(c, 16)})`));
      return {
        surface, offOutline: ratio(off.border, surface), offOutlineWidth: off.borderWidth, offThumb: ratio(off.thumb, off.fill),
        onFill: on.fill, primary, onThumb: ratio(on.thumb, on.fill), disOpacity: dis.opacity, offOpacity: off.opacity,
        checkbox: ratio(edge('cb-off'), surface), radio: ratio(edge('rd-off'), surface),
      };
    }, theme);
    check(`${theme}: the OFF outline is at least 3:1 against the card (${m.offOutline}:1, ${m.offOutlineWidth}px)`, m.offOutline >= 3 && m.offOutlineWidth >= 1);
    check(`${theme}: the OFF thumb is at least 3:1 against the track (${m.offThumb}:1)`, m.offThumb >= 3);
    check(`${theme}: ON is the primary colour (${m.onFill} / ${m.primary}) with a contrasting thumb (${m.onThumb}:1)`,
      JSON.stringify(m.onFill) === JSON.stringify(m.primary) && m.onThumb >= 3);
    check(`${theme}: a disabled OFF switch is faded (opacity ${m.disOpacity} against ${m.offOpacity})`, m.disOpacity < m.offOpacity);
    check(`${theme}: an unchecked checkbox's outline is at least 3:1 against the card (${m.checkbox}:1)`, m.checkbox >= 3);
    check(`${theme}: an unchecked radio's outline is at least 3:1 against the card (${m.radio}:1)`, m.radio >= 3);
  }

  // The thumb sits inside the outline with a gap on every side and centred vertically, in both states. Pixel sizes on a
  // rem-sized track put the ON thumb on the right edge under a 14px root (the Playground's): gap 0.
  const geo = await page.evaluate(() => {
    const m = (id) => {
      const t = document.getElementById(id).shadowRoot.querySelector('.track');
      const a = t.getBoundingClientRect(), b = t.querySelector('.thumb').getBoundingClientRect();
      return { left: b.left - a.left, right: a.right - b.right, top: b.top - a.top, bottom: a.bottom - b.bottom };
    };
    return { off: m('sw-off'), on: m('sw-on') };
  });
  for (const [state, g] of Object.entries(geo)) {
    const r = (v) => Math.round(v * 100) / 100;
    check(`the ${state} thumb sits inside the track (gaps L ${r(g.left)} R ${r(g.right)} T ${r(g.top)} B ${r(g.bottom)} px), centred vertically`,
      Math.min(g.left, g.right, g.top, g.bottom) >= 2 && Math.abs(g.top - g.bottom) <= 0.6);
  }

  check(`no page errors (${pageErrors.join(' | ') || 'none'})`, pageErrors.length === 0);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nswitch-contrast-check: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
