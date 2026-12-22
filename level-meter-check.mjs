// Birko TASK-1114 (FEATURE-015 D18) — b-level-meter, the segmented level meter with adjustable zones (the desktop's
// BLevelMeter, TASK-672). Checked in Chrome on the real component:
//   - the level lights its share of the segments, clamped (above 1, below 0, not a number);
//   - the peak line sits at the far edge of its segment; no peak, no line;
//   - zones: the default green / yellow / red at 0 / 0.6 / 0.85 from the theme tokens, custom zones in any order, a
//     reversed "bad when low" list, a list starting above 0, setZones() from script, and an unsafe colour dropped;
//   - assistive tech reads a meter: role="meter", aria-valuenow 0-100, the label (default from i18n).
//
//   node build.js && node level-meter-check.mjs        (exit 1 on any FAIL)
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await launchBrowser({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
try {
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: 'networkidle0' });
  const defined = await page.evaluate(() => customElements.whenDefined('b-level-meter').then(() => true, () => false))
    .catch(() => false);
  const exists = await page.evaluate(() => !!customElements.get('b-level-meter'));
  check('b-level-meter is defined', exists && defined);
  if (!exists) throw new Error('b-level-meter is not defined: nothing else can be checked');

  /** Mounts a meter with the given attributes and returns what it rendered. */
  const mount = (attrs, script) => page.evaluate(async (attrs, script) => {
    document.getElementById('lm')?.remove();
    const host = document.createElement('div');
    host.id = 'lm';
    host.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;width:300px;height:200px;background:var(--b-bg)';
    const m = document.createElement('b-level-meter');
    for (const [k, v] of Object.entries(attrs)) m.setAttribute(k, v);
    host.appendChild(m);
    document.body.appendChild(host);
    await new Promise((r) => setTimeout(r, 30));
    if (script === 'setZones') m.setZones([{ start: 0.5, color: 'rgb(1, 2, 3)' }, { start: 0, color: 'rgb(4, 5, 6)' }]);
    await new Promise((r) => setTimeout(r, 30));
    const root = m.shadowRoot;
    const meter = root.querySelector('.meter');
    const segs = [...root.querySelectorAll('.seg')];
    const peak = root.querySelector('.peak');
    // Resolve a token to the colour a probe gets, to compare against a segment's computed background.
    const tok = (name) => { const d = document.createElement('div'); d.style.background = `var(${name})`; host.appendChild(d);
      const c = getComputedStyle(d).backgroundColor; d.remove(); return c; };
    return {
      count: segs.length,
      lit: segs.filter((s) => !s.classList.contains('unlit')).length,
      colours: segs.map((s) => getComputedStyle(s).backgroundColor),
      peak: peak ? { bottom: peak.style.bottom, left: peak.style.left } : null,
      role: meter?.getAttribute('role'), now: meter?.getAttribute('aria-valuenow'), min: meter?.getAttribute('aria-valuemin'),
      max: meter?.getAttribute('aria-valuemax'), label: meter?.getAttribute('aria-label'),
      ok: tok('--b-color-success'), warn: tok('--b-color-warning'), bad: tok('--b-color-danger'),
    };
  }, attrs, script);

  // Lit count, clamping.
  for (const [level, segs, lit] of [['0.62', '20', 12], ['1', '20', 20], ['0', '20', 0], ['1.5', '16', 16], ['-1', '16', 0], ['abc', '16', 0], ['0.5', '16', 8]]) {
    const r = await mount({ level, segments: segs });
    check(`level ${level} on ${segs} segments lights ${lit} (lit ${r.lit} of ${r.count})`, r.count === Number(segs) && r.lit === lit);
  }
  const one = await mount({ level: '1', segments: '0' });
  check(`a segment count below one is one (${one.count})`, one.count === 1 && one.lit === 1);

  // Peak.
  let r = await mount({ peak: '0.5', segments: '16' });
  check(`peak 0.5 on 16 segments marks the edge at 50% (${r.peak?.bottom})`, Math.abs(parseFloat(r.peak?.bottom) - 50) < 0.01);
  r = await mount({ peak: '0', segments: '16' });
  check('peak 0 draws no line', r.peak === null);
  r = await mount({ peak: '0.01', segments: '16', orientation: 'horizontal' });
  check(`a small peak marks the first segment's edge, horizontally (${r.peak?.left})`, Math.abs(parseFloat(r.peak?.left) - 6.25) < 0.01);

  // Default zones.
  r = await mount({ level: '1', segments: '20' });
  check('without zones: green below 0.6', r.colours[0] === r.ok && r.colours[11] === r.ok);
  check('without zones: yellow from 0.6', r.colours[12] === r.warn && r.colours[16] === r.warn);
  check('without zones: red from 0.85', r.colours[17] === r.bad && r.colours[19] === r.bad);

  // Custom zones: reversed, listed out of order.
  r = await mount({ level: '1', segments: '20', zones: '0.3:var(--b-color-success), 0:var(--b-color-danger), 0.15:var(--b-color-warning)' });
  check('reversed zones in any order: red, then yellow from 0.15, then green from 0.3',
    r.colours[0] === r.bad && r.colours[2] === r.bad && r.colours[3] === r.warn && r.colours[6] === r.ok && r.colours[19] === r.ok);
  r = await mount({ level: '1', segments: '10', zones: '0.5:rgb(10, 20, 30), 0.8:rgb(40, 50, 60)' });
  check('a list starting above 0 colours the bottom with its lowest zone',
    r.colours[0] === 'rgb(10, 20, 30)' && r.colours[8] === 'rgb(40, 50, 60)');
  r = await mount({ level: '1', segments: '10' }, 'setZones');
  check('setZones() from script', r.colours[0] === 'rgb(4, 5, 6)' && r.colours[5] === 'rgb(1, 2, 3)');
  r = await mount({ level: '1', segments: '20', zones: '0:red;background:url(x)' });
  check('an unsafe zone colour is dropped (back to the default zones)', r.colours[0] === r.ok && r.colours[19] === r.bad);

  // Review: a zone colour may only be colour syntax, so it can never make the browser fetch something.
  r = await mount({ level: '1', segments: '20', zones: '0:url(logout)' });
  check('a url() zone colour is dropped (back to the default zones)', r.colours[0] === r.ok && r.colours[19] === r.bad);
  r = await mount({ level: '1', segments: '10', zones: '0:var(x)' });
  check('var() must name a custom property', r.colours[0] === r.ok);
  r = await mount({ level: '1', segments: '10', zones: '0:color-mix(in srgb, rgb(255, 0, 0) 50%, rgb(0, 0, 255))' });
  check(`a colour function is kept (${r.colours[0]})`, r.colours[0] !== r.ok && r.colours[0] !== 'rgba(0, 0, 0, 0)');

  // Review: setLevel(level, peak) renders once, not once per attribute.
  const renders = await page.evaluate(async () => {
    const m = document.querySelector('#lm b-level-meter');
    let n = 0;
    const original = m.render.bind(m);
    m.render = () => { n++; return original(); };
    m.setLevel(0.3, 0.6);
    await new Promise((r) => setTimeout(r, 20));
    return n;
  });
  check(`setLevel(level, peak) renders once (${renders})`, renders === 1);

  // Assistive tech.
  r = await mount({ level: '0.42' });
  check(`role="meter" with 0-100 and the value (${r.role} ${r.min}-${r.max} now ${r.now})`,
    r.role === 'meter' && r.min === '0' && r.max === '100' && r.now === '42');
  check(`the default label comes from i18n (${r.label})`, r.label === 'Level');
  r = await mount({ level: '0.9', label: 'Free space' });
  check(`a label attribute names it (${r.label})`, r.label === 'Free space' && r.now === '90');
} catch (e) {
  check(`no error (${e.message})`, false);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`level-meter-check: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
