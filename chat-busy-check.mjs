// Birko TASK-1071 (asked for by DraCode TASK-250) — b-chat's one button only sent, and only with text, so an app could not
// offer Stop for a running reply. A busy b-chat (`busy` / `setBusy`) now reads Stop while the input is empty and emits
// `stop`; typing turns it back to Send, which sends as before; Enter never stops; `disabled` wins; not busy is unchanged.
// Checked in Chrome, with real clicks and typing.
//
//   node build.js && node chat-busy-check.mjs        (exit 1 on any FAIL)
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
  await page.waitForFunction(() => !!customElements.get('b-chat'));

  const mount = (attrs = '') => page.evaluate(async (extra) => {
    document.getElementById('cb-host')?.remove();
    const host = document.createElement('div');
    host.id = 'cb-host';
    host.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;width:480px;height:320px;background:var(--b-bg)';
    host.innerHTML = `<b-chat id="cb-chat" ${extra}></b-chat>`;
    document.body.prepend(host);
    const c = document.getElementById('cb-chat');
    window.__cb = [];
    c.addEventListener('send', (e) => window.__cb.push(`send:${e.detail.text}`));
    c.addEventListener('stop', (e) => window.__cb.push(`stop:${e.detail == null ? '' : JSON.stringify(e.detail)}`));
    await new Promise((r) => setTimeout(r, 50));
  }, attrs);
  const events = () => page.evaluate(() => window.__cb.join(','));
  const clear = () => page.evaluate(() => { window.__cb.length = 0; });
  // What the button reads to a person (the visible label) and to a screen reader (its accessible name), and its width.
  const button = () => page.evaluate(() => {
    const b = document.getElementById('cb-chat').shadowRoot.getElementById('send-btn');
    const shown = b.classList.contains('dual') ? [...b.querySelectorAll('.lbl')].find((l) => getComputedStyle(l).visibility !== 'hidden')?.textContent : b.textContent.trim();
    return { shown, width: Math.round(b.getBoundingClientRect().width), disabled: b.disabled };
  });
  const accName = async () => {
    const h = await page.evaluateHandle(() => document.getElementById('cb-chat').shadowRoot.getElementById('send-btn'));
    const snap = await page.accessibility.snapshot({ root: h, interestingOnly: false });
    return snap?.name;
  };
  const clickBtn = async () => {
    const h = await page.evaluateHandle(() => document.getElementById('cb-chat').shadowRoot.getElementById('send-btn'));
    await h.click(); await new Promise((r) => setTimeout(r, 50));
  };
  const focusInput = () => page.evaluate(() => document.getElementById('cb-chat').focusInput());
  // The attribute when setBusy is missing, so a b-chat without busy mode fails the steps below instead of ending the run.
  const busy = (b) => page.evaluate((v) => { const c = document.getElementById('cb-chat'); if (c.setBusy) c.setBusy(v); else c.toggleAttribute('busy', v); }, b);

  // Not busy: as before.
  await mount();
  let b = await button();
  check(`not busy: the button reads Send (${b.shown})`, b.shown === 'Send');
  await clickBtn();
  check(`not busy, empty: a click emits nothing (${await events() || 'nothing'})`, (await events()) === '');
  await focusInput(); await page.keyboard.type('hi'); await clickBtn();
  check(`not busy, text: a click sends (${await events()})`, (await events()) === 'send:hi');

  // Busy, empty: Stop.
  await mount(); await busy(true); await clear();
  b = await button();
  check(`busy, empty: the button reads Stop (${b.shown})`, b.shown === 'Stop');
  check(`and its accessible name is Stop (${await accName()})`, (await accName()) === 'Stop');
  const stopWidth = b.width;
  await clickBtn();
  check(`busy, empty: a click emits stop with no detail, and no send (${await events()})`, (await events()) === 'stop:');

  // Busy, text: Send again, same width; it sends; then Stop again.
  await clear(); await focusInput(); await page.keyboard.type('next');
  b = await button();
  check(`busy, typing: the button reads Send (${b.shown})`, b.shown === 'Send');
  check(`and its accessible name is Send (${await accName()})`, (await accName()) === 'Send');
  check(`and keeps its width (${stopWidth} → ${b.width})`, b.width === stopWidth);
  await clickBtn();
  check(`busy, text: a click sends, no stop (${await events()})`, (await events()) === 'send:next');
  b = await button();
  check(`after sending, the empty input turns it back to Stop (${b.shown})`, b.shown === 'Stop');

  // Whitespace counts as empty (it would not send).
  await focusInput(); await page.keyboard.type('   ');
  check(`busy, only spaces: Stop (${(await button()).shown})`, (await button()).shown === 'Stop');
  await page.evaluate(() => { const i = document.getElementById('cb-chat').shadowRoot.getElementById('input'); i.value = ''; i.dispatchEvent(new Event('input')); });

  // Enter never stops.
  await clear(); await focusInput(); await page.keyboard.press('Enter'); await new Promise((r) => setTimeout(r, 50));
  check(`busy, empty: Enter emits nothing (${await events() || 'nothing'})`, (await events()) === '');
  await page.keyboard.type('queued'); await page.keyboard.press('Enter'); await new Promise((r) => setTimeout(r, 50));
  check(`busy, text: Enter sends (${await events()})`, (await events()) === 'send:queued');

  // Text typed before the chat turns busy stays, and the button reads Send.
  await mount(); await focusInput(); await page.keyboard.type('draft'); await busy(true);
  const kept = await page.evaluate(() => document.getElementById('cb-chat').shadowRoot.getElementById('input').value);
  check(`turning busy keeps the typed text (${kept}) and reads Send (${(await button()).shown})`, kept === 'draft' && (await button()).shown === 'Send');

  // Not busy again: as before.
  await busy(false);
  await page.evaluate(() => { const i = document.getElementById('cb-chat').shadowRoot.getElementById('input'); i.value = ''; i.dispatchEvent(new Event('input')); });
  await clear(); await clickBtn();
  check(`busy off, empty: Send, and a click emits nothing (${(await button()).shown}, ${await events() || 'nothing'})`, (await button()).shown === 'Send' && (await events()) === '');

  // disabled wins over busy.
  await mount('disabled busy'); await clear();
  b = await button();
  check(`disabled and busy: the button reads Send, disabled (${b.shown}, ${b.disabled})`, b.shown === 'Send' && b.disabled);
  await clickBtn();
  check(`and a click emits nothing (${await events() || 'nothing'})`, (await events()) === '');

  // The busy attribute works as well as setBusy, and stopLabel / bwc.chat.stop name it.
  await mount('busy');
  check(`the busy attribute alone shows Stop (${(await button()).shown})`, (await button()).shown === 'Stop');
  await page.evaluate(() => document.getElementById('cb-chat').setConfig({ stopLabel: 'Halt' }));
  check(`stopLabel names it (${(await button()).shown})`, (await button()).shown === 'Halt');
  // A stop label much longer than Send: the button is as wide for both, so typing does not move it.
  await page.evaluate(() => document.getElementById('cb-chat').setConfig({ stopLabel: 'Stop the reply' }));
  const wStop = (await button()).width;
  await focusInput(); await page.keyboard.type('x');
  const wSend = (await button()).width;
  check(`with a long stop label, typing keeps the width (${wStop} → ${wSend})`, (await button()).shown === 'Send' && wStop === wSend);

  check(`no page errors (${pageErrors.join(' | ') || 'none'})`, pageErrors.length === 0);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nchat-busy-check: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
