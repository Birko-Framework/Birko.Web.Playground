// Birko TASK-1099 (asked for by WorkoutTracker TASK-163) — a disabled b-button used to refuse the pointer
// (`pointer-events: none` on the host), so a tap fell through to whatever lay behind it and nothing said why the button
// was dead. Now the host absorbs the tap, no click listener on it or above it runs, and `disabled-reason` shows the
// reason in a bubble (cancel `disabled-press` to show it yourself). Checked in Chrome with real mouse clicks, because
// the mechanism is the browser's: a disabled form-associated element gets no click, only pointer events.
//
//   node build.js && node button-disabled-reason-check.mjs        (exit 1 on any FAIL)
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
const REASON = 'Run the timer first.';

const browser = await launchBrowser({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => !!customElements.get('b-button') && !!customElements.get('b-tooltip'));

  // One b-button inside a wrapper that listens for clicks, the "layout behind the button" a tap used to land on.
  // `inner` wraps the button (a <fieldset disabled> for that case). Every click heard is logged by who heard it.
  const mount = (attrs, inner = (b) => b) => page.evaluate(async (extra, innerSrc) => {
    document.getElementById('dr-host')?.remove();
    const host = document.createElement('div');
    host.id = 'dr-host';
    host.style.cssText = 'position:fixed;top:200px;left:40px;z-index:99999;padding:24px;background:var(--b-bg)';
    const wrap = new Function('b', `return (${innerSrc})(b)`);
    host.innerHTML = `<input id="dr-before"> ${wrap(`<b-button id="dr-btn" ${extra}>Done</b-button>`)}`;
    document.body.prepend(host);
    window.__dr = [];
    host.addEventListener('click', () => window.__dr.push('behind'));
    const b = document.getElementById('dr-btn');
    b.addEventListener('click', () => window.__dr.push('button'));
    b.addEventListener('disabled-press', (e) => window.__dr.push(`press:${e.detail.reason}`));
    await new Promise((r) => setTimeout(r, 50));
  }, attrs, inner.toString());
  const heard = () => page.evaluate(() => window.__dr.join(','));
  const press = async () => {
    const r = await page.evaluate(() => { const b = document.getElementById('dr-btn').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await page.mouse.click(r.x, r.y);
    await new Promise((res) => setTimeout(res, 80));
  };
  // The bubble as a person sees it: the b-tooltip's popover, open, and its text.
  const bubble = () => page.evaluate(() => {
    const tip = document.getElementById('dr-btn').shadowRoot.querySelector('.reason-tip')?.shadowRoot?.querySelector('.tip');
    return { open: !!tip && tip.matches(':popover-open'), text: tip?.textContent.trim() ?? '' };
  });
  const height = () => page.evaluate(() => Math.round(document.getElementById('dr-btn').getBoundingClientRect().height));

  // Enabled: the positive control. Its click reaches its own listener and the layout behind it.
  await mount('');
  const liveHeight = await height();
  await press();
  check(`enabled: the click reaches the button and the layout behind it (${await heard()})`, (await heard()) === 'button,behind');
  check('enabled: no bubble', !(await bubble()).open);
  // A button with no reason must not pay for one: a table can hold hundreds of buttons.
  await mount('disabled');
  check('no reason: no tooltip and no hidden spans are rendered', await page.evaluate(() => {
    const root = document.getElementById('dr-btn').shadowRoot;
    return !root.querySelector('b-tooltip') && !root.querySelector('.reason');
  }));

  // Disabled with a reason: absorbed, explained.
  await mount(`disabled disabled-reason="${REASON}"`);
  check(`disabled: the reason adds no height to the button (${await height()}px vs ${liveHeight}px)`, (await height()) === liveHeight);
  await press();
  check(`disabled: nothing on the button or behind it hears the tap, disabled-press does (${await heard()})`, (await heard()) === `press:${REASON}`);
  let bub = await bubble();
  check(`disabled: the bubble shows the reason (${bub.open}, "${bub.text}")`, bub.open && bub.text === REASON);
  const a11y = await page.evaluate(() => {
    const root = document.getElementById('dr-btn').shadowRoot;
    const inner = root.querySelector('button');
    const desc = root.getElementById(inner.getAttribute('aria-describedby') ?? '');
    return { desc: desc?.textContent.trim() ?? '', announced: root.querySelector('[role="status"]')?.textContent.trim() ?? '', disabled: inner.disabled };
  });
  check(`disabled: the reason is the button's accessible description ("${a11y.desc}")`, a11y.desc === REASON);
  check(`disabled: the reason is announced in the live region ("${a11y.announced}")`, a11y.announced === REASON);
  check('disabled: the inner button is still natively disabled (no new focus stop)', a11y.disabled);
  await page.focus('#dr-before');
  await page.keyboard.press('Tab');
  check('disabled: Tab skips the disabled button', await page.evaluate(() => document.activeElement?.id !== 'dr-btn'));
  await page.mouse.click(5, 5);
  await new Promise((r) => setTimeout(r, 80));
  check('disabled: the next tap anywhere closes the bubble', !(await bubble()).open);

  // The consumer takes the reason: disabled-press cancelled, no bubble.
  await mount(`disabled disabled-reason="${REASON}"`);
  await page.evaluate(() => document.getElementById('dr-btn').addEventListener('disabled-press', (e) => e.preventDefault()));
  await press();
  check(`cancelled disabled-press: the event fired (${await heard()})`, (await heard()) === `press:${REASON}`);
  check('cancelled disabled-press: no bubble', !(await bubble()).open);

  // Disabled, no reason: absorbed in silence.
  await mount('disabled');
  await press();
  check(`disabled, no reason: nothing hears the tap (${await heard() || 'nothing'})`, (await heard()) === '');
  check('disabled, no reason: no bubble', !(await bubble()).open);

  // A disabled <fieldset> disables the button without the attribute.
  await mount('', (b) => `<fieldset disabled style="border:0;padding:0;margin:0">${b}</fieldset>`);
  await press();
  check(`disabled fieldset: nothing hears the tap (${await heard() || 'nothing'})`, (await heard()) === '');

  // Loading is not the disabled attribute, so the browser does deliver its click: the guard must stop it.
  await mount('loading');
  await press();
  check(`loading: nothing hears the tap (${await heard() || 'nothing'})`, (await heard()) === '');

  // A reason on an enabled button says nothing: the button is not disabled.
  await mount(`disabled-reason="${REASON}"`);
  await press();
  check(`enabled with a reason: it just clicks (${await heard()})`, (await heard()) === 'button,behind');
  check('enabled with a reason: no bubble, no description', !(await bubble()).open
    && await page.evaluate(() => !document.getElementById('dr-btn').shadowRoot.querySelector('button').hasAttribute('aria-describedby')));

  check(`no page errors (${pageErrors.join(' | ') || 'none'})`, pageErrors.length === 0);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
