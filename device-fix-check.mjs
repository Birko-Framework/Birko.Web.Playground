// Headless check for the 2026-08-01 device-pass fixes in Birko.Web.Components. These three defects are
// invisible to `verify.mjs`, which loads one 800x600 light-theme page: the overlay-width bug only shows
// below the modal's max-width cap (i.e. on a phone), the tint-token bug only shows under `data-theme=dark`,
// and the date-picker rule only applies under a coarse pointer. So this script drives the same built
// playground bundle three ways — narrow viewport, dark theme, emulated coarse pointer — and asserts the
// geometry / contrast numbers directly.
//
// Run: node build.js && node device-fix-check.mjs      (exit 0 = all pass, 1 = a FAIL)
// Every assertion carries its measured number in the NAME, so a failure says what it saw, not just "false".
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
const port = server.address().port;
const url = `http://localhost:${port}/`;

const results = [];
const check = (name, ok) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

const browser = await launchBrowser({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

// Measures one overlay component: renders it, opens it, and reports the <dialog> box, the styled card
// inside it, and the footer's last button. `card` is `.modal` for b-modal and `.dialog` for b-confirm-dialog.
const measure = (tag, cardSel, attrs = {}) => page.evaluate(async (tag, cardSel, attrs) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (tag === 'b-modal') {
    el.innerHTML = '<p>body</p><div slot="footer"><b-button>OK</b-button></div>';
  }
  document.body.appendChild(el);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  // b-modal opens with open(); b-confirm-dialog with show(), which returns the answer promise (left
  // unawaited on purpose — _answer() resolves it when we close below).
  if (typeof el.open === 'function') el.open();
  else if (typeof el.show === 'function') void el.show();
  await new Promise((r) => setTimeout(r, 120));

  const dlg = el.shadowRoot.querySelector('dialog');
  const card = el.shadowRoot.querySelector(cardSel);
  const btns = [...el.shadowRoot.querySelectorAll('.overlay-footer b-button, .overlay-footer ::slotted(*)')];
  const slotted = el.querySelectorAll('[slot="footer"] b-button');
  const lastBtn = btns.at(-1) ?? [...slotted].at(-1) ?? null;
  const r = (n) => Math.round(n * 100) / 100;
  const box = (n) => n && { left: r(n.left), right: r(n.right), width: r(n.width) };
  const out = {
    open: dlg.open,
    dialog: box(dlg.getBoundingClientRect()),
    card: box(card.getBoundingClientRect()),
    btn: box(lastBtn?.getBoundingClientRect()),
    viewport: window.innerWidth,
  };
  dlg.close();
  el.remove();
  return out;
}, tag, cardSel, attrs);

const load = async (theme, viewport) => {
  await page.setViewport(viewport);
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
  await new Promise((r) => setTimeout(r, 200));
  const applied = await page.evaluate(() => document.documentElement.dataset.theme);
  if (applied !== theme) throw new Error(`theme did not apply: wanted ${theme}, got ${applied}`);
};

// ── 1. Overlay width at phone size ────────────────────────────────────────────────────────────────────
// The bug: `width: 90%` resolved against the <dialog>, which the UA sizes as fit-content — i.e. against a
// box derived from this very child. The card came out ~10% narrower than the dialog around it and pinned
// to its left, so a right-aligned footer read as "the buttons are shifted left". Only visible below the
// max-width cap, hence 390px (iPhone-class). The invariant that holds at every width: the card FILLS the
// dialog it lives in (dialogBase gives <dialog> border:none/padding:0, so they must measure equal).
await load('light', { width: 390, height: 844, deviceScaleFactor: 2 });

for (const [label, tag, sel, attrs] of [
  ['b-modal (default)', 'b-modal', '.modal', { title: 'T' }],
  ['b-modal size=sm', 'b-modal', '.modal', { title: 'T', size: 'sm' }],
  ['b-modal size=lg', 'b-modal', '.modal', { title: 'T', size: 'lg' }],
  ['b-confirm-dialog', 'b-confirm-dialog', '.dialog', { title: 'Delete item?', message: 'This action cannot be undone.', variant: 'danger' }],
]) {
  const m = await measure(tag, sel, attrs);
  const dw = m.dialog.width, cw = m.card.width;
  // Guard first: a dialog that never opened measures 0x0, and every geometry assertion below would pass
  // vacuously (0 === 0, "not left-pinned", "fits the viewport"). Caught exactly that when b-confirm-dialog
  // was driven with open() instead of show().
  check(`${label} @390px: the dialog actually opened (open=${m.open}, ${cw}px wide)`, m.open === true && cw > 0);
  check(`${label} @390px: card fills its <dialog> (card ${cw}px / dialog ${dw}px)`, Math.abs(cw - dw) <= 1);
  check(`${label} @390px: card is not left-pinned inside the dialog (left offset ${Math.round(m.card.left - m.dialog.left)}px)`,
    Math.abs(m.card.left - m.dialog.left) <= 1);
  check(`${label} @390px: card fits the 390px viewport (${cw}px, left ${m.card.left}px)`,
    m.card.left >= -0.5 && m.card.right <= 390.5);
  check(`${label} @390px: dialog is centred (left ${m.dialog.left}px vs right gap ${Math.round(390 - m.dialog.right)}px)`,
    Math.abs(m.dialog.left - (390 - m.dialog.right)) <= 2);
  if (m.btn) {
    // The reported symptom, measured: the footer's last button ended ~39px short of the dialog's right edge.
    // Once the card fills the dialog, that gap is just the footer's own padding.
    const gap = Math.round(m.dialog.right - m.btn.right);
    check(`${label} @390px: footer button sits one padding step from the dialog edge (gap ${gap}px)`, gap <= 30);
  }
}

// ── 2. Desktop back-compat ────────────────────────────────────────────────────────────────────────────
// Above the cap, `90vw` is clamped by max-width to exactly the same px the old `90%` produced, so an
// existing desktop consumer must measure unchanged. Tokens resolve against a 14px root (the Birko reset
// sets html{font-size:--b-text-base}), so 32.5rem = 455px and 23.75rem = 332.5px — asserted against a live
// probe rather than those literals, so a rescale of the token can't silently break this.
await load('light', { width: 1280, height: 900 });
const probe = (expr) => page.evaluate((e) => {
  const d = document.createElement('div');
  d.style.cssText = `position:absolute;visibility:hidden;width:${e}`;
  document.body.appendChild(d);
  const w = Math.round(d.getBoundingClientRect().width * 100) / 100;
  d.remove();
  return w;
}, expr);

const capModal = await probe('var(--b-modal-width, 32.5rem)');
const capSm = await probe('var(--b-modal-width-sm, 23.75rem)');
const dm = await measure('b-modal', '.modal', { title: 'T' });
const dc = await measure('b-confirm-dialog', '.dialog', { title: 'T', message: 'm' });
check(`b-modal @1280px opened (open=${dm.open}, ${dm.card.width}px)`, dm.open === true && dm.card.width > 0);
check(`b-confirm-dialog @1280px opened (open=${dc.open}, ${dc.card.width}px)`, dc.open === true && dc.card.width > 0);
check(`b-modal @1280px still caps at --b-modal-width (${dm.card.width}px = ${capModal}px)`, Math.abs(dm.card.width - capModal) <= 1);
check(`b-confirm-dialog @1280px still caps at --b-modal-width-sm (${dc.card.width}px = ${capSm}px)`, Math.abs(dc.card.width - capSm) <= 1);
check(`b-modal @1280px: card still fills its dialog (${dm.card.width}px / ${dm.dialog.width}px)`, Math.abs(dm.card.width - dm.dialog.width) <= 1);
check(`b-confirm-dialog @1280px: card still fills its dialog (${dc.card.width}px / ${dc.dialog.width}px)`, Math.abs(dc.card.width - dc.dialog.width) <= 1);

// ── 3. Dark-theme tint tokens ─────────────────────────────────────────────────────────────────────────
// dark.css darkened only --b-color-primary-light; the other four kept their light-page pastel while
// --b-text flipped to near-white. Two different pairs ride on these tokens and BOTH have to hold, which is
// why the fix is asserted from the token side rather than from one component:
//   --b-text on the tint            → b-stale-banner, b-sync-status, b-markdown-editor  (the reported bug)
//   --b-color-{name} on the tint    → b-badge, b-stat                                    (must not regress)
const contrastReport = await page.evaluate(async (theme) => {
  document.documentElement.setAttribute('data-theme', theme);
  await new Promise((r) => setTimeout(r, 120));
  const cs = getComputedStyle(document.documentElement);
  const rgb = (v) => {
    const d = document.createElement('div');
    d.style.color = v; document.body.appendChild(d);
    const m = getComputedStyle(d).color.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
    d.remove();
    return m;
  };
  const lum = (c) => {
    const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  const text = cs.getPropertyValue('--b-text').trim();
  const out = {};
  for (const name of ['success', 'warning', 'danger', 'info', 'primary']) {
    const tint = cs.getPropertyValue(`--b-color-${name}-light`).trim();
    out[name] = { tint, onText: ratio(text, tint) };
  }
  return out;
}, 'dark');

for (const [name, m] of Object.entries(contrastReport)) {
  // AA for body text is 4.5:1. b-stale-banner's warning line is small text on the tint.
  check(`dark: --b-text on --b-color-${name}-light is AA-legible (${m.onText}:1 on ${m.tint})`, m.onText >= 4.5);
}

// ── 3b. Rendered text on tints and fills, every theme (TASK-130 / TASK-599) ─────────────────────────────────
// Birko.DesignTokens.Tests' ContrastTests measures every pair from tokens.json; this proves the COMPONENTS paint
// those pairs: a badge reading --b-color-x instead of --b-color-x-text would pass the token gate and fail here.
// Badge and toast text is 11–14px, so the floor is AA's 4.5:1 (the old 3:1 "large text" bar was never theirs).
// `inverse` is measured inside a [data-theme="inverse"] box over each page theme, as a consumer uses it.
const rendered = await page.evaluate(async () => {
  const parse = (v) => v.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
  const lum = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (fg, bg) => { const [x, y] = [lum(parse(fg)), lum(parse(bg))].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  const out = [];
  for (const theme of ['light', 'dark', 'neon', 'finstat']) {
    document.documentElement.setAttribute('data-theme', theme);
    for (const inverse of [false, true]) {
      const host = document.createElement('div');
      if (inverse) host.setAttribute('data-theme', 'inverse');
      host.innerHTML = ['primary', 'success', 'warning', 'danger', 'info'].map((v) => `<b-badge variant="${v}">${v}</b-badge>`).join('')
        + ['success', 'error', 'warning', 'info'].map((v) => `<b-toast-item variant="${v}" message="${v}"></b-toast-item>`).join('');
      document.body.appendChild(host);
      await new Promise((r) => setTimeout(r, 60));
      for (const el of host.children) {
        const inner = el.shadowRoot?.querySelector('.badge, .toast');
        if (!inner) { out.push({ where: `${inverse ? 'inverse/' : ''}${theme}`, what: el.tagName, ratio: 0, fg: 'not rendered', bg: '' }); continue; }
        const cs = getComputedStyle(inner);
        out.push({ where: `${inverse ? 'inverse/' : ''}${theme}`, what: `${el.tagName.toLowerCase()} ${el.getAttribute('variant')}`,
          ratio: ratio(cs.color, cs.backgroundColor), fg: cs.color, bg: cs.backgroundColor });
      }
      host.remove();
    }
  }
  document.documentElement.setAttribute('data-theme', 'dark');
  return out;
});
for (const m of rendered) check(`${m.where}: ${m.what} text is AA (${m.ratio}:1, ${m.fg} on ${m.bg})`, m.ratio >= 4.5);

// ── 3b'. Danger and warning badges read as urgent (TASK-599, option B, the user's pick 2026-11-26) ────────────
// AA alone passed while the badges read as subtle on a phone in daylight. b-badge's danger / warning now paint their
// own stronger pair (--b-badge-*) in light and dark; every other theme points that pair at its own shared tokens, and
// the shared -light / -text tokens (diffs, banners, menus, stats) keep their values.
const urgency = await page.evaluate(async () => {
  const EXPECT = {
    light: { danger: ['rgb(161, 26, 26)', 'rgb(254, 202, 202)'], warning: ['rgb(124, 58, 3)', 'rgb(253, 230, 138)'],
      shared: { danger: 'rgb(254, 226, 226)', warning: 'rgb(254, 243, 199)' } },
    dark: { danger: ['rgb(254, 202, 202)', 'rgb(95, 26, 26)'], warning: ['rgb(252, 211, 77)', 'rgb(92, 61, 6)'],
      shared: { danger: 'rgb(63, 29, 29)', warning: 'rgb(61, 44, 10)' } },
  };
  const out = [];
  for (const theme of ['light', 'dark', 'neon', 'finstat', 'inverse']) {
    document.documentElement.setAttribute('data-theme', theme);
    const host = document.createElement('div');
    host.innerHTML = '<b-badge variant="danger">danger</b-badge><b-badge variant="warning">warning</b-badge>'
      + '<i data-probe="danger" style="color:var(--b-color-danger-text);background:var(--b-color-danger-light)"></i>'
      + '<i data-probe="warning" style="color:var(--b-color-warning-text);background:var(--b-color-warning-light)"></i>';
    document.body.appendChild(host);
    await new Promise((r) => setTimeout(r, 60));
    for (const v of ['danger', 'warning']) {
      const cs = getComputedStyle(host.querySelector(`b-badge[variant="${v}"]`).shadowRoot.querySelector('.badge'));
      const probe = getComputedStyle(host.querySelector(`[data-probe="${v}"]`));
      out.push({ theme, v, fg: cs.color, bg: cs.backgroundColor, sharedFg: probe.color, sharedBg: probe.backgroundColor, expect: EXPECT[theme] });
    }
    host.remove();
  }
  document.documentElement.setAttribute('data-theme', 'dark');
  return out;
});
for (const m of urgency) {
  if (m.expect) {
    const [fg, bg] = m.expect[m.v];
    check(`${m.theme}: ${m.v} badge paints the stronger pair (${m.fg} on ${m.bg}; want ${fg} on ${bg})`, m.fg === fg && m.bg === bg);
    check(`${m.theme}: the shared ${m.v}-light other components use is unchanged (${m.sharedBg}; want ${m.expect.shared[m.v]})`,
      m.sharedBg === m.expect.shared[m.v]);
  } else {
    check(`${m.theme}: ${m.v} badge keeps the theme's own pair (${m.fg} on ${m.bg}; shared ${m.sharedFg} on ${m.sharedBg})`,
      m.fg === m.sharedFg && m.bg === m.sharedBg);
  }
}

// ── 3b'''. Small status elements read like the badge of the same meaning; large areas stay calm (TASK-993) ──────
// The user's decision (2026-12-23, option B of the preview): a negative b-stat delta chip is badge-sized, so it paints
// the danger badge's pair; a large area (the stale banner, as for diff lines and row highlights) keeps the shared tint.
const smallVsLarge = await page.evaluate(async () => {
  const out = [];
  for (const theme of ['light', 'dark', 'neon', 'finstat', 'inverse']) {
    document.documentElement.setAttribute('data-theme', theme);
    const host = document.createElement('div');
    host.innerHTML = '<b-badge variant="danger">danger</b-badge><b-stat label="Errors" value="37" delta="+9" trend="up" sentiment="negative"></b-stat>'
      + '<b-stale-banner message="offline"></b-stale-banner>'
      + '<i data-probe="warning" style="background:var(--b-color-warning-light)"></i>';
    document.body.appendChild(host);
    await new Promise((r) => setTimeout(r, 80));
    const badge = getComputedStyle(host.querySelector('b-badge').shadowRoot.querySelector('.badge'));
    const chipEl = host.querySelector('b-stat').shadowRoot.querySelector('.negative');
    const chip = chipEl ? getComputedStyle(chipEl) : null;
    const bannerEl = host.querySelector('b-stale-banner').shadowRoot.querySelector('.stale-banner');
    out.push({ theme, badge: [badge.color, badge.backgroundColor], chip: chip ? [chip.color, chip.backgroundColor] : null,
      banner: bannerEl ? getComputedStyle(bannerEl).backgroundColor : null,
      sharedWarning: getComputedStyle(host.querySelector('[data-probe="warning"]')).backgroundColor });
    host.remove();
  }
  document.documentElement.setAttribute('data-theme', 'dark');
  return out;
});
for (const m of smallVsLarge) {
  check(`${m.theme}: a negative b-stat chip paints the danger badge's pair (${m.chip?.join(' on ') ?? 'no chip'}; badge ${m.badge.join(' on ')})`,
    !!m.chip && m.chip[0] === m.badge[0] && m.chip[1] === m.badge[1]);
  check(`${m.theme}: the stale banner keeps the shared warning tint (${m.banner}; shared ${m.sharedWarning})`, m.banner === m.sharedWarning);
}

// ── 3b''''. Danger and warning markers carry a full-hue edge, and keep their size (TASK-1118) ──────────────────────
// The user's decision (2026-12-23): a 1px ring in the theme's full hue, no glyph (the text names the state). Inset, so a
// danger badge is exactly as tall as its neighbours. Checked against the theme's own --b-color-danger / -warning.
const edges = await page.evaluate(async () => {
  const out = [];
  for (const theme of ['light', 'dark', 'neon', 'finstat', 'inverse']) {
    document.documentElement.setAttribute('data-theme', theme);
    const host = document.createElement('div');
    host.innerHTML = '<b-badge variant="primary">p</b-badge><b-badge variant="danger">d</b-badge><b-badge variant="warning">w</b-badge>'
      + '<b-stat label="E" value="1" delta="+1" trend="up" sentiment="negative"></b-stat>'
      + '<i data-hue="danger" style="color:var(--b-color-danger)"></i><i data-hue="warning" style="color:var(--b-color-warning)"></i>';
    document.body.appendChild(host);
    await new Promise((r) => setTimeout(r, 80));
    const inner = (sel) => host.querySelector(sel).shadowRoot.querySelector('.badge, .negative');
    const hue = (v) => getComputedStyle(host.querySelector(`[data-hue="${v}"]`)).color;
    const ring = (el) => getComputedStyle(el).boxShadow;
    out.push({ theme, hue: { danger: hue('danger'), warning: hue('warning') },
      danger: ring(inner('b-badge[variant="danger"]')), warning: ring(inner('b-badge[variant="warning"]')),
      stat: ring(inner('b-stat')), primary: ring(inner('b-badge[variant="primary"]')),
      hPrimary: inner('b-badge[variant="primary"]').getBoundingClientRect().height, hDanger: inner('b-badge[variant="danger"]').getBoundingClientRect().height });
    host.remove();
  }
  document.documentElement.setAttribute('data-theme', 'dark');
  return out;
});
const isRing = (shadow, colour) => shadow.includes(colour) && /0px 0px 0px 1px inset/.test(shadow);
for (const m of edges) {
  check(`${m.theme}: the danger badge has a 1px inset ring in the theme's danger hue (${m.danger}; hue ${m.hue.danger})`, isRing(m.danger, m.hue.danger));
  check(`${m.theme}: the warning badge has a 1px inset ring in the theme's warning hue (${m.warning}; hue ${m.hue.warning})`, isRing(m.warning, m.hue.warning));
  check(`${m.theme}: a negative b-stat chip has the danger ring (${m.stat})`, isRing(m.stat, m.hue.danger));
  check(`${m.theme}: a primary badge has no ring (${m.primary}), and a danger badge is as tall as it (${m.hDanger} / ${m.hPrimary})`,
    m.primary === 'none' && Math.abs(m.hDanger - m.hPrimary) < 0.01);
}

// ── 3b''. b-sync-status's chips look like the badge of the same meaning, AA in every theme (TASK-994) ─────────
// Reps measured the offline chip at 2.86:1: it painted the base --b-color-warning on its tint, a pair the token gate never
// declares and 3b never rendered. The user's decision (option B): Offline = the warning badge, Syncing = the info badge,
// "not saved" = the danger badge, so each chip is checked against a b-badge rendered beside it, and for AA.
const syncChips = async (offline) => {
  await page.setOfflineMode(offline);
  return page.evaluate(async (offline) => {
    const parse = (v) => v.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
    const lum = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (fg, bg) => { const [x, y] = [lum(parse(fg)), lum(parse(bg))].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
    const out = [];
    for (const theme of ['light', 'dark', 'neon', 'finstat', 'inverse']) {
      document.documentElement.setAttribute('data-theme', theme);
      const host = document.createElement('div');
      host.innerHTML = '<b-sync-status></b-sync-status><b-badge variant="warning">w</b-badge><b-badge variant="info">i</b-badge><b-badge variant="danger">d</b-badge>';
      document.body.appendChild(host);
      await customElements.whenDefined('b-sync-status');
      host.querySelector('b-sync-status').bind({ pendingCount: 2, deadCount: 1, onChange: () => () => {} });
      await new Promise((r) => setTimeout(r, 60));
      const root = host.querySelector('b-sync-status').shadowRoot;
      const badge = (v) => getComputedStyle(host.querySelector(`b-badge[variant="${v}"]`).shadowRoot.querySelector('.badge'));
      const parts = [[offline ? 'offline chip' : 'syncing chip', root.querySelector('.chip'), offline ? 'warning' : 'info'],
        ['"not saved" button', root.querySelector('button.dead'), 'danger']];
      for (const [what, el, like] of parts) {
        const cs = getComputedStyle(el); const b = badge(like);
        out.push({ theme, what, like, fg: cs.color, bg: cs.backgroundColor, ratio: ratio(cs.color, cs.backgroundColor),
          sameAsBadge: cs.color === b.color && cs.backgroundColor === b.backgroundColor, badge: `${b.color} on ${b.backgroundColor}` });
      }
      host.remove();
    }
    document.documentElement.setAttribute('data-theme', 'dark');
    return out;
  }, offline);
};
const sync = [...await syncChips(false), ...await syncChips(true)];
await page.setOfflineMode(false);
for (const m of sync) {
  check(`${m.theme}: b-sync-status ${m.what} text is AA (${m.ratio}:1, ${m.fg} on ${m.bg})`, m.ratio >= 4.5);
  check(`${m.theme}: b-sync-status ${m.what} looks like the ${m.like} badge (${m.fg} on ${m.bg}; badge ${m.badge})`, m.sameAsBadge);
}

// ── 3c. b-json-diff's coloured text, every theme (TASK-951) ────────────────────────────────────────────────
// The diff paints the semantic -text colours on its own card and on added/removed highlights, pairs the token gate
// never sees. Measured on 2026-11-21 in dark: the added value at 2.80:1 and every marker under 4.5:1, because the card
// sat on --b-bg-tertiary and the values on a translucent tint. Every coloured element, in both views, against the
// background actually composited behind it (translucent layers included).
const diffContrast = await page.evaluate(async () => {
  const parse = (v) => (v.match(/[\d.]+/g) || []).map(Number);
  const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (fg, bg) => { const [x, y] = [lum(fg), lum(bg)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  const behind = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement || n.getRootNode()?.host) {
      const v = parse(getComputedStyle(n).backgroundColor);
      if (v.length === 3 || (v.length === 4 && v[3] > 0)) { layers.push(v); if (v.length === 3 || v[3] >= 1) break; }
    }
    let base = (layers.pop() ?? [255, 255, 255]).slice(0, 3);
    while (layers.length) { const [r, g, b, a = 1] = layers.pop(); base = [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)]; }
    return base;
  };
  const SELECTORS = ['.st-added > .row .marker', '.st-removed > .row .marker', '.st-modified > .row .marker', '.st-changed > .row .marker',
    '.count', 'ins', 'del', '.summary .n-added', '.summary .n-removed', '.summary .n-changed'];
  const out = [];
  for (const theme of ['light', 'dark', 'neon', 'finstat']) {
    document.documentElement.setAttribute('data-theme', theme);
    for (const inverse of [false, true]) {
      const host = document.createElement('div');
      if (inverse) host.setAttribute('data-theme', 'inverse');
      const d = document.createElement('b-json-diff');
      d.setAttribute('label-a', 'production'); d.setAttribute('label-b', 'localhost');
      host.appendChild(d);
      document.body.appendChild(host);
      d.setOptions({ ignore: ['**.Url'], arrays: [{ path: 'Items', key: 'Id' }] });
      d.setData({ Name: 'Birko', Version: 1, Url: 'https://a', Items: [{ Id: 1, Price: 10 }, { Id: 2, Price: 20 }], Legacy: true },
        { Name: 'Birko', Version: 2, Url: 'https://b', Items: [{ Id: 2, Price: 20 }, { Id: 1, Price: 12 }, { Id: 3, Price: 5 }], Tags: ['new'] });
      await new Promise((r) => setTimeout(r, 80));
      for (const view of ['tree', 'split']) {
        d.shadowRoot.querySelector(`.view-${view}`)?.click();
        await new Promise((r) => setTimeout(r, 60));
        d.shadowRoot.querySelector('.expand-all')?.click();
        await new Promise((r) => setTimeout(r, 60));
        const seen = new Set();
        for (const sel of SELECTORS) {
          for (const el of d.shadowRoot.querySelectorAll(sel)) {
            if (!el.textContent.trim() || el.getBoundingClientRect().height === 0) continue;
            const fg = parse(getComputedStyle(el).color), bg = behind(el);
            const key = `${sel}|${fg.join(',')}|${bg.map(Math.round).join(',')}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ where: `${inverse ? 'inverse/' : ''}${theme} ${view}`, what: sel, ratio: ratio(fg, bg),
              fg: `rgb(${fg.slice(0, 3).join(',')})`, bg: `rgb(${bg.map(Math.round).join(',')})` });
          }
        }
      }
      host.remove();
    }
  }
  document.documentElement.setAttribute('data-theme', 'dark');
  return out;
});
check(`TASK-951: b-json-diff coloured text was measured (${diffContrast.length} element/background pairs)`, diffContrast.length >= 64);
for (const m of diffContrast) check(`TASK-951: ${m.where}: b-json-diff ${m.what} is AA (${m.ratio}:1, ${m.fg} on ${m.bg})`, m.ratio >= 4.5);

// A rendered consumer, so this is not purely a token-arithmetic result: b-stale-banner is the component
// the device pass actually reported as unreadable.
const banner = await page.evaluate(async () => {
  const el = document.createElement('b-stale-banner');
  el.setAttribute('stale', '');
  document.body.appendChild(el);
  await new Promise((r) => setTimeout(r, 200));
  const inner = el.shadowRoot?.querySelector('.banner, [class*="banner"]') ?? el.shadowRoot?.firstElementChild;
  const s = inner ? getComputedStyle(inner) : null;
  const out = s ? { bg: s.backgroundColor, color: s.color } : null;
  el.remove();
  return out;
});
if (banner) {
  const bannerRatio = await page.evaluate(({ bg, color }) => {
    const parse = (v) => v.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
    const lum = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const [x, y] = [lum(parse(color)), lum(parse(bg))].sort((p, q) => q - p);
    return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
  }, banner);
  check(`dark: b-stale-banner text on its own background is AA-legible (${bannerRatio}:1, ${banner.color} on ${banner.bg})`, bannerRatio >= 4.5);
}

// Light theme tints must be untouched: the dark fix was dark-only, and TASK-599 moved the TEXT, not the tints.
const lightReport = await page.evaluate(async () => {
  document.documentElement.setAttribute('data-theme', 'light');
  await new Promise((r) => setTimeout(r, 120));
  const cs = getComputedStyle(document.documentElement);
  return Object.fromEntries(['success', 'warning', 'danger', 'info'].map((n) => [n, cs.getPropertyValue(`--b-color-${n}-light`).trim()]));
});
check(`light theme tints unchanged (${JSON.stringify(lightReport)})`,
  lightReport.success === '#dcfce7' && lightReport.warning === '#fef3c7' && lightReport.danger === '#fee2e2' && lightReport.info === '#cffafe');

// ── 4. b-date-picker under a coarse pointer ───────────────────────────────────────────────────────────
// The iOS spill itself is NOT reproducible here — Safari's platform-rendered date control is what carries
// the intrinsic width, and Chromium/desktop-WebKit do not. What IS testable is the part that can regress
// silently: the rule must apply under a coarse pointer and must NOT reach a fine one (desktop keeps its
// calendar affordance, which -webkit-appearance:none strips).
// How the pointer is emulated: puppeteer's emulateMediaFeatures() whitelists only prefers-color-scheme /
// prefers-reduced-motion / color-gamut / forced-colors and THROWS on `pointer`. Raw
// Emulation.setEmulatedMedia works, but silently no-ops unless `media` is also sent — which is how the
// first version of this check reported a desktop `appearance: auto` as a failed fix. Viewport-level touch
// emulation is what a phone actually is, so use that and assert the media query really flipped.
const emulatePointer = (value) => page.setViewport(
  value === 'coarse'
    ? { width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true }
    : { width: 1280, height: 900, hasTouch: false, isMobile: false });

await emulatePointer('coarse');
const coarseApplied = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
await emulatePointer('fine');
const fineApplied = await page.evaluate(() => matchMedia('(pointer: fine)').matches);
// Without this guard the two checks below would both read a desktop pointer and the coarse one would
// look like a broken fix rather than a broken harness.
check(`pointer emulation actually flips the media query (coarse=${coarseApplied}, fine=${fineApplied})`,
  coarseApplied && fineApplied);

const appearanceUnder = async (pointer) => {
  await emulatePointer(pointer);
  return page.evaluate(async () => {
    const el = document.createElement('b-date-picker');
    el.setAttribute('native', '');
    document.body.appendChild(el);
    await new Promise((r) => setTimeout(r, 200));
    const input = el.shadowRoot?.querySelector('input[type="date"]');
    const out = input ? getComputedStyle(input).webkitAppearance || getComputedStyle(input).appearance : 'NO-NATIVE-INPUT';
    el.remove();
    return out;
  });
};
const coarse = await appearanceUnder('coarse');
const fine = await appearanceUnder('fine');
check(`b-date-picker native input drops the UA appearance under pointer:coarse (got "${coarse}")`, coarse === 'none');
check(`b-date-picker keeps the desktop calendar affordance under pointer:fine (got "${fine}")`, fine !== 'none' && fine !== 'NO-NATIVE-INPUT');

// Same rule, measured where the report came from: a native date field inside a size="sm" modal on a phone.
await load('light', { width: 390, height: 844, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const inModal = await page.evaluate(async () => {
  const modal = document.createElement('b-modal');
  modal.setAttribute('title', 'Mark exception');
  modal.setAttribute('size', 'sm');
  modal.innerHTML = '<b-date-picker native label="Date"></b-date-picker>';
  document.body.appendChild(modal);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  modal.open();
  await new Promise((r) => setTimeout(r, 250));
  const card = modal.shadowRoot.querySelector('.modal').getBoundingClientRect();
  const dp = modal.querySelector('b-date-picker');
  const input = dp.shadowRoot?.querySelector('input');
  const ib = input.getBoundingClientRect();
  const out = { card: Math.round(card.width), cardRight: Math.round(card.right), inputRight: Math.round(ib.right), input: Math.round(ib.width) };
  modal.close();
  modal.remove();
  return out;
});
check(`b-date-picker native field stays inside a size=sm modal on a phone (input ${inModal.input}px right ${inModal.inputRight}px vs card ${inModal.card}px right ${inModal.cardRight}px)`,
  inModal.inputRight <= inModal.cardRight);

// ── 5. Shadow depth across every theme ────────────────────────────────────────────────────────────────
// Why here: a shadow token is only wrong *in a theme*, which is exactly the blind spot this file exists
// for. dark/neon/inverse had never overridden --b-shadow-xl, so the level every overlay uses (b-modal,
// b-drawer, b-confirm-dialog, b-command-palette, b-tour) fell through to the light :root value and landed
// WEAKER than --b-shadow four rungs below it. Nothing could see that: --b-shadow-* has no DOM, no ARIA and
// no geometry, so verify.mjs and every in-page smoke suite are blind to it by construction. It has to be
// measured off rendered pixels.
//
// The metric is INK — the delta summed down the column below the box — not the single deepest pixel. Peak
// alone punishes a wide, soft shadow: finstat's xl is deliberately broad and diffuse (0 20px 70px -25px)
// and reads as the theme's deepest level to the eye while measuring a lower peak than its md. Ink credits
// spread and depth together, and it is the ordering, not the absolute number, that is the contract.
const THEMES = ['light', 'dark', 'neon', 'finstat', 'inverse'];
const LEVELS = ['--b-shadow-sm', '--b-shadow', '--b-shadow-md', '--b-shadow-lg', '--b-shadow-xl'];
const SW = 140, SH = 90, GAP = 90, TOP = 80;

// Screenshot the page, then hand the PNG back INTO it and read pixels off a canvas. Real CSS rendering
// rather than a re-implementation of the blur, and no PNG decoder needed on the node side.
const sampleStage = async () => {
  const uri = `data:image/png;base64,${await page.screenshot({ encoding: 'base64' })}`;
  return page.evaluate(async (uri, LEVELS, SW, SH, GAP, TOP) => {
    const img = new Image();
    await new Promise((res) => { img.onload = res; img.src = uri; });
    const cv = document.createElement('canvas');
    cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const px = (x, y) => [...ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 3);
    const bg = px(10, img.height - 10);                       // stage background, clear of every swatch
    const dev = (p) => Math.max(...p.map((c, k) => Math.abs(c - bg[k])));

    const levels = LEVELS.map((lv, i) => {
      const cx = Math.round(GAP + i * (SW + GAP) + SW / 2);
      let ink = 0, peak = 0;
      for (let dy = 1; dy <= 60; dy++) { const d = dev(px(cx, TOP + SH + dy)); ink += d; peak = Math.max(peak, d); }
      return { lv, ink, peak };
    });
    // What separates a real b-card from the page: surface step, 1px border and shadow together. dark and
    // inverse set --b-bg-secondary == --b-bg-elevated, so their cards have NO surface step and the border
    // carries the whole job — measured as legible as light's, but nothing else would notice if it stopped.
    const card = document.querySelector('#shadow-stage b-card')?.getBoundingClientRect();
    let edge = 0;
    if (card) for (let dy = -6; dy <= 6; dy++) edge = Math.max(edge, dev(px(card.x + card.width / 2, card.y + dy)));
    return { levels, edge, stageBg: `rgb(${bg.join(',')})` };
  }, uri, LEVELS, SW, SH, GAP, TOP);
};

await load('light', { width: 1200, height: 460, deviceScaleFactor: 1 });
await page.evaluate((LEVELS, SW, SH, GAP, TOP) => {
  const stage = document.createElement('div');
  stage.id = 'shadow-stage';
  stage.style.cssText = 'position:fixed; inset:0; z-index:99999; background:var(--b-bg-secondary);';
  stage.innerHTML = LEVELS.map((lv, i) => `
    <div style="position:absolute; left:${GAP + i * (SW + GAP)}px; top:${TOP}px; width:${SW}px; height:${SH}px;
      background:var(--b-bg); border-radius:8px; box-shadow:var(${lv});"></div>`).join('')
    + `<b-card style="position:absolute; left:${GAP}px; top:${TOP + SH + 120}px; width:260px;">card</b-card>`;
  document.body.appendChild(stage);
}, LEVELS, SW, SH, GAP, TOP);
await new Promise((r) => setTimeout(r, 400));

// Precondition: a stage that never rendered measures 0 everywhere and every ordering assertion below
// would pass vacuously — the same trap as a <dialog> that never opened.
const lightStage = await sampleStage();
check(`premise: the shadow stage renders and the levels are non-zero (ink ${lightStage.levels.map((l) => l.ink).join('/')} on ${lightStage.stageBg})`,
  lightStage.levels.every((l) => l.ink > 0));

for (const theme of THEMES) {
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
  await new Promise((r) => setTimeout(r, 200));
  const { levels, edge } = await sampleStage();

  const inks = levels.map((l) => l.ink);
  const inverted = levels.slice(1).map((l, i) => (l.ink < levels[i].ink ? `${levels[i].lv} > ${l.lv}` : null)).filter(Boolean);
  check(`${theme}: shadow scale rises sm -> xl (ink ${inks.join(' < ')})${inverted.length ? ` — INVERTED: ${inverted.join(', ')}` : ''}`,
    inverted.length === 0);

  // xl is the overlay level; on a dark page it is the one that silently fell back to light's value.
  const xl = levels.at(-1);
  check(`${theme}: --b-shadow-xl is the deepest level and reads (ink ${xl.ink}, peak ${xl.peak})`,
    xl.ink === Math.max(...inks) && xl.peak >= 6);

  check(`${theme}: a b-card is delineated from the page (edge delta ${edge})`, edge >= 8);
}

// ── 6. b-segmented clears the 44 x 44 touch floor under a coarse pointer ──────────────────────────────
// The floor itself is a framework fix, but for its first two months its ONLY regression test lived in a
// consumer repo (Reps' layout-invariants family E). That is backwards for a shared component, and it cost
// something concrete: the consumer's suite runs the `sk` locale, where every label is long enough to clear
// the floor from padding alone, so the height-only version of the fix stayed green there while the English
// "All" pill shipped at 36.6 x 44. This group measures the component directly, with a deliberately
// SHORT label, so the framework can no longer ship the regression and wait for a consumer to notice.
//
// Both axes, because that is the criterion (Apple HIG / WCAG 2.1 SC 2.5.5 — not SC 2.5.8, which is 24 x 24).
const segmentedUnder = async (pointer) => {
  await emulatePointer(pointer);
  return page.evaluate(async () => {
    const el = document.createElement('b-segmented');
    document.body.appendChild(el);
    // "All" / "On" is the shape that fails: a short label leaves a padding-derived width under the floor.
    el.setOptions([{ value: 'all', label: 'All' }, { value: 'thirty', label: '30 days' }]);
    el.setAttribute('value', 'all');
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const bs = [...el.shadowRoot.querySelectorAll('button')].map((b) => {
      const r = b.getBoundingClientRect();
      return { label: b.textContent.trim(), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
    });
    el.remove();
    return bs;
  });
};
const segCoarse = await segmentedUnder('coarse');
const segFine = await segmentedUnder('fine');
const worst = (bs, k) => Math.min(...bs.map((b) => b[k]));
check(`b-segmented clears 44px in HEIGHT under pointer:coarse (narrowest ${worst(segCoarse, 'h')}px of ${segCoarse.map((b) => b.h).join('/')})`,
  worst(segCoarse, 'h') >= 43.5);
check(`b-segmented clears 44px in WIDTH under pointer:coarse — the "All" case (narrowest ${worst(segCoarse, 'w')}px of ${segCoarse.map((b) => `${b.label}=${b.w}`).join(' ')})`,
  worst(segCoarse, 'w') >= 43.5);
// The other half of the policy: this is a coarse-pointer rule, so a desktop toolbar must stay dense. A fix
// that floored every pointer type would pass the two checks above and silently re-size every consumer.
check(`b-segmented stays dense under pointer:fine — the rule is coarse-only (${segFine.map((b) => `${b.w}x${b.h}`).join(' ')})`,
  worst(segFine, 'h') < 43.5);

// ── 6b. Every touch floor reads --b-touch-target: unset unchanged, set honoured, 0px declined (Birko TASK-139) ──
// The owner's rule for the catalogue: a component floors its own tap targets under a coarse pointer, always through
// that one token, and declining it gives back the component's desktop size, never nothing. Each floored element is
// measured on a fine pointer (its desktop size), then coarse with the token unset, 48px, 0px on :root, and 0px on the
// component alone. b-time's stepper sits in a closed panel, so its button's computed min-height is read instead.
const FLOORS = {
  segmented: { tag: 'b-segmented', sel: 'button', setup: (el) => el.setOptions([{ value: 'a', label: 'All' }, { value: 'b', label: '30 days' }]) },
  rating: { tag: 'b-rating', sel: '.stars:not(.readonly) .star', attrs: { label: 'Rate' } },
  stepper: { tag: 'b-qty-stepper', sel: '.step', attrs: { label: 'Qty' } },
  roundBtn: { tag: 'b-carousel', sel: '.round-btn.arrow', html: '<div>1</div><div>2</div>' },
  timeBtn: { tag: 'b-time', sel: '.ts-btn', computed: true, attrs: { label: 'At' } },
};
const measureFloors = async (pointer, rootToken, ownToken) => {
  await emulatePointer(pointer);
  return page.evaluate(async (floors, rootToken, ownToken) => {
    document.documentElement.style.removeProperty('--b-touch-target');
    if (rootToken) document.documentElement.style.setProperty('--b-touch-target', rootToken);
    const out = {};
    for (const [name, f] of Object.entries(floors)) {
      const el = document.createElement(f.tag);
      for (const [k, v] of Object.entries(f.attrs ?? {})) el.setAttribute(k, v);
      if (f.html) el.innerHTML = f.html;
      if (ownToken) el.style.setProperty('--b-touch-target', ownToken);
      document.body.appendChild(el);
      if (f.setup) new Function('el', `(${f.setup})(el)`)(el);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const node = el.shadowRoot.querySelector(f.sel);
      if (!node) { out[name] = { missing: true }; el.remove(); continue; }
      if (f.computed) {
        out[name] = { h: parseFloat(getComputedStyle(node).minHeight) || 0, w: null, font: null };
      } else {
        const r = node.getBoundingClientRect();
        out[name] = { h: Math.round(r.height * 10) / 10, w: Math.round(r.width * 10) / 10, font: parseFloat(getComputedStyle(node).fontSize) };
      }
      el.remove();
    }
    document.documentElement.style.removeProperty('--b-touch-target');
    return out;
  }, Object.fromEntries(Object.entries(FLOORS).map(([k, f]) => [k, { ...f, setup: f.setup ? String(f.setup) : null }])), rootToken, ownToken);
};
const floorFine = await measureFloors('fine');
const floorCoarse = await measureFloors('coarse');
const floor48 = await measureFloors('coarse', '48px');
const floorOffRoot = await measureFloors('coarse', '0px');
const floorOffOwn = await measureFloors('coarse', null, '0px');
for (const name of Object.keys(FLOORS)) {
  const show = (m) => m.missing ? 'missing' : `${m.w ?? '-'}x${m.h}${m.font ? ` ${m.font}px` : ''}`;
  check(`${name}: measured (fine ${show(floorFine[name])}, coarse ${show(floorCoarse[name])})`, !floorFine[name].missing && !floorCoarse[name].missing);
  check(`${name}: unset, the touch floor is unchanged — at least 44px (${floorCoarse[name].h})`, floorCoarse[name].h >= 43.5);
  check(`${name}: --b-touch-target: 48px is honoured (${floor48[name].h})`, floor48[name].h >= 47.5);
  const same = (a, b) => Math.abs(a.h - b.h) <= 0.5 && (a.w === null || Math.abs(a.w - b.w) <= 0.5) && (a.font === null || a.font === b.font);
  check(`${name}: 0px on :root declines it — the desktop size (${show(floorOffRoot[name])} vs fine ${show(floorFine[name])})`, same(floorOffRoot[name], floorFine[name]));
  check(`${name}: 0px on the component alone declines it too (${show(floorOffOwn[name])})`, same(floorOffOwn[name], floorFine[name]));
}

// ── 7. EVERY text-entry control in the catalogue clears the iOS 16px floor ────────────────────────────
// This is the sweep TASK-126 asked for, and the reason it is a sweep rather than another patch: iOS zooming
// a focused sub-16px control has now been fixed FOUR times in this library and its consumers — TASK-050 added
// the `--b-input-font-size` token, TASK-085 covered the hand-rolled forms, TASK-107 the session surfaces, and
// TASK-126 the searchable combobox. Every one of those fixed the controls that existed at the time. None
// established that the whole catalogue sits above the floor, so the fifth instance was always going to arrive.
//
// The mechanism every escape shares is CSS specificity, not a missing token. `formControlSheet` bumps
// `input, select, textarea` to max(16px, ...) under `@media (pointer: coarse)` — a bare element selector, at
// (0,0,1). ANY rule that names a class or the host outranks it, inside that media query too:
//   · `.combo-input { font-size: ... }` in b-select              → 12.25px (TASK-126, the reported defect)
//   · `:host([size="sm"]) input` in the shared sheet             → 11.4px  (found by this sweep)
//   · `:host([size="lg"]) input` in the shared sheet             → 14px    (found by this sweep — still under)
//   · b-tag-input's own copies of the two size rules             → same
// So a component author does not have to do anything unusual to opt out of the floor; writing an ordinary
// size rule is enough. That is why the guard has to measure the rendered catalogue rather than review diffs.
//
// Deliberately NOT swept, with the reason, so the exclusions stop being rediscovered:
//   · b-range / b-checkbox / b-radio / b-switch / b-segmented / b-option-group / b-button — not text entry;
//     iOS zooms on focused TEXT input only. (b-segmented has its own floor: section 6, a touch-target rule.)
//   · b-file-upload — its `input type=file` opens a system picker and is never focused for typing.
//   · b-inline-edit — renders no field until activated; covered by the b-input case it delegates to.
const TEXT_ENTRY_CASES = [
  ['b-input', { label: 'L' }],
  ['b-input', { label: 'L', type: 'decimal' }],
  ['b-input', { label: 'L', type: 'number' }],
  ['b-input', { label: 'L', size: 'sm' }],
  ['b-input', { label: 'L', size: 'lg' }],
  ['b-textarea', { label: 'L' }],
  ['b-textarea', { label: 'L', size: 'sm' }],
  ['b-select', { label: 'L' }],
  ['b-select', { label: 'L', searchable: '' }],
  ['b-select', { label: 'L', searchable: '', size: 'sm' }],
  ['b-search-input', {}],
  ['b-tag-input', { label: 'L' }],
  ['b-tag-input', { label: 'L', size: 'sm' }],
  // Its search field is rendered only when `searchable` AND the panel is open, so both are needed or the
  // case measures nothing. That is not a defect in the component — it is the harness having to ask correctly.
  ['b-multi-select', { label: 'L', searchable: '' }, { open: true }],
  ['b-date-picker', { label: 'L', native: '' }],
  ['b-date-range-picker', { label: 'L' }],
  ['b-datetime-picker', { label: 'L' }],
  ['b-time', { label: 'L' }],
  ['b-color-picker', { label: 'L' }],
  ['b-markdown-editor', { label: 'L' }],
  ['b-qty-stepper', { label: 'L' }],
  ['b-qty-stepper', { label: 'L', size: 'sm' }],
];

const sweepTextEntry = async (pointer) => {
  await emulatePointer(pointer);
  return page.evaluate(async (cases) => {
    // The same exclusions the consumer-side invariant uses: a control iOS never zooms into is not a finding.
    const SKIP = new Set(['hidden', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'button', 'reset']);
    const out = [];
    for (const [tag, attrs, opts = {}] of cases) {
      const el = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      document.body.appendChild(el);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (opts.open) {
        el.setOptions?.([{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]);
        el.shadowRoot?.querySelector('.container')?.click();
        await new Promise((r) => setTimeout(r, 120));
      }
      const label = tag + (attrs.searchable !== undefined ? '[searchable]' : '')
        + (attrs.size ? `[size=${attrs.size}]` : '') + (attrs.type ? `[type=${attrs.type}]` : '');
      const fields = [...(el.shadowRoot?.querySelectorAll('input, textarea, select') ?? [])]
        .filter((f) => !SKIP.has(f.type));
      // A component that renders no field measures nothing — which must not read as "measured and fine",
      // the exact vacuity that let the combobox ship. Recorded as a size of 0 so it fails the floor loudly.
      if (!fields.length) out.push({ label, field: 'NO FIELD RENDERED', size: 0 });
      for (const f of fields) {
        out.push({ label, field: f.tagName.toLowerCase() + (f.className ? `.${f.className}` : ''),
          size: Math.round(parseFloat(getComputedStyle(f).fontSize) * 100) / 100 });
      }
      el.remove();
    }
    return out;
  }, TEXT_ENTRY_CASES);
};

const coarseFields = await sweepTextEntry('coarse');
const undersized = coarseFields.filter((f) => f.size < 16);
// The full list is printed on every run, pass or fail: "which controls are covered" is the thing TASK-126
// says gets rediscovered each time, and a number nobody prints is a number nobody can check.
console.log(`\n  --- text-entry sweep under pointer:coarse (${coarseFields.length} fields) ---`);
for (const f of coarseFields) console.log(`      ${f.size >= 16 ? ' ok ' : 'UNDER'} ${f.size}px  ${f.label} > ${f.field}`);
check(`every text-entry control clears the iOS 16px floor under pointer:coarse `
  + `(${coarseFields.length} measured, ${undersized.length} under: ${undersized.map((f) => `${f.label}=${f.size}px`).join(', ') || 'none'})`,
  undersized.length === 0);
// Same policy half as section 6: the floor is a coarse-pointer rule. If it leaked to every pointer, desktop
// forms would silently grow, and the check above would still be green.
const fineFields = await sweepTextEntry('fine');
const fineBase = fineFields.find((f) => f.label === 'b-input' && f.field.startsWith('input'));
check(`the floor stays coarse-only — a desktop b-input keeps the base size (${fineBase?.size}px)`,
  fineBase != null && fineBase.size < 16);

// ── 8. b-gallery zoom: full-screen on a phone, framed with a clickable backdrop from 48rem (TASK-550) ─────
const galleryZoom = async (viewport) => {
  await load('light', viewport);
  const box = await page.evaluate(async () => {
    const g = document.createElement('b-gallery');
    g.innerHTML = '<img alt="A" src="icon.svg"><img alt="B" src="icon.svg">';
    document.body.append(g);
    await new Promise((r) => setTimeout(r, 100));
    g.openZoom();
    await new Promise((r) => setTimeout(r, 100));
    const d = g.shadowRoot.querySelector('dialog.zoom');
    const b = d.getBoundingClientRect();
    return { open: d.open, left: b.left, top: b.top, width: b.width, height: b.height, vw: window.innerWidth, vh: window.innerHeight };
  });
  // A real click at the top-left corner — on the backdrop when framed, on the panel when full-screen.
  await page.mouse.click(4, 4);
  await new Promise((r) => setTimeout(r, 100));
  const openAfter = await page.evaluate(() => {
    const g = document.querySelector('b-gallery');
    const open = g.shadowRoot.querySelector('dialog.zoom').open;
    g.closeZoom(); g.remove();
    return open;
  });
  return { ...box, openAfter };
};
const zPhone = await galleryZoom({ width: 390, height: 844 });
// The same phone, but a page that overflows sideways (the Playground's Layout section measured 433px on 390): the
// zoom must still cover everything that is visible, edge to edge — a 100vw zoom left a strip either side.
const zWide = await (async () => {
  await load('light', { width: 390, height: 844, isMobile: true, hasTouch: true });
  return page.evaluate(async () => {
    const spacer = document.createElement('div');
    spacer.style.cssText = 'width:440px;height:1px';
    document.body.append(spacer);
    const g = document.createElement('b-gallery');
    g.innerHTML = '<img alt="A" src="icon.svg"><img alt="B" src="icon.svg">';
    document.body.append(g);
    await new Promise((r) => setTimeout(r, 100));
    g.openZoom();
    await new Promise((r) => setTimeout(r, 100));
    const b = g.shadowRoot.querySelector('dialog.zoom').getBoundingClientRect();
    const out = { left: b.left, right: b.right, vw: window.innerWidth };
    g.closeZoom(); g.remove(); spacer.remove();
    return out;
  });
})();
check(`gallery zoom on a phone covers an overflowing page edge to edge (${Math.round(zWide.left)}..${Math.round(zWide.right)} of ${zWide.vw})`,
  zWide.left <= 0.5 && zWide.right >= zWide.vw - 0.5 && zWide.vw > 390);
check(`gallery zoom on a phone fills the screen (${Math.round(zPhone.width)}x${Math.round(zPhone.height)} of ${zPhone.vw}x${zPhone.vh})`,
  zPhone.open && zPhone.width >= zPhone.vw - 1 && zPhone.height >= zPhone.vh - 1);
check('…and a tap in its corner (the panel, not a backdrop) keeps it open', zPhone.openAfter === true);
const zDesk = await galleryZoom({ width: 1280, height: 800 });
check(`gallery zoom on a desktop is a framed panel with backdrop around it (${Math.round(zDesk.width)}x${Math.round(zDesk.height)} at ${Math.round(zDesk.left)},${Math.round(zDesk.top)} of ${zDesk.vw}x${zDesk.vh})`,
  zDesk.open && zDesk.width < zDesk.vw * 0.95 && zDesk.height < zDesk.vh * 0.95 && zDesk.left > 0 && zDesk.top > 0);
check('…and a click on the backdrop closes it', zDesk.openAfter === false);

// ── b-gallery with a real mouse: the strip's ‹ › buttons and dragging a magnified photo (TASK-1055) ──────────
// gallery-smoke drives these with synthetic pointer events; this is the browser's own input, which is what a
// shopper's mouse produces (pointer capture, the click after a drag, text selection).
{
  await load('light', { width: 1280, height: 800 });
  const pt = await page.evaluate(async () => {
    const g = document.createElement('b-gallery');
    g.style.cssText = 'display:block;width:30rem';
    // Square photos: magnified to twice the pane's width, a square is taller than the pane too, so both directions pan.
    const square = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#fca"/></svg>');
    g.innerHTML = Array.from({ length: 14 }, (_, i) => `<img alt="Photo ${i + 1}" src="${square}">`).join('');
    document.body.prepend(g);
    await new Promise((r) => setTimeout(r, 150));
    const b = g.shadowRoot.querySelector('.strip-next').getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await page.mouse.click(pt.x, pt.y);
  await new Promise((r) => setTimeout(r, 700));
  const strip = await page.evaluate(() => {
    const g = document.querySelector('b-gallery');
    const s = g.shadowRoot.querySelector('.thumbs');
    return { left: s.scrollLeft, width: s.clientWidth, index: g.index, prevDisabled: g.shadowRoot.querySelector('.strip-prev').disabled };
  });
  check(`a real click on the strip's next button scrolls it about a width (${Math.round(strip.left)} of ${strip.width}) and keeps the image`,
    strip.left > strip.width * 0.5 && strip.index === 0 && !strip.prevDisabled);

  const z = await page.evaluate(async () => {
    const g = document.querySelector('b-gallery');
    g.openZoom();
    await new Promise((r) => setTimeout(r, 200));
    const p = g.shadowRoot.querySelector('.zoom-pane').getBoundingClientRect();
    return { x: p.left + p.width / 2, y: p.top + p.height / 2 };
  });
  await page.mouse.click(z.x, z.y);   // a click without movement magnifies
  await new Promise((r) => setTimeout(r, 100));
  const before = await page.evaluate(() => {
    const pane = document.querySelector('b-gallery').shadowRoot.querySelector('.zoom-pane');
    return { magnified: pane.classList.contains('magnified'), left: pane.scrollLeft, top: pane.scrollTop };
  });
  await page.mouse.move(z.x, z.y);
  await page.mouse.down();
  await page.mouse.move(z.x - 30, z.y - 20, { steps: 4 });
  await page.mouse.move(z.x - 60, z.y - 40, { steps: 4 });
  await page.mouse.up();
  await new Promise((r) => setTimeout(r, 100));
  const after = await page.evaluate(() => {
    const g = document.querySelector('b-gallery');
    const pane = g.shadowRoot.querySelector('.zoom-pane');
    const out = { magnified: pane.classList.contains('magnified'), dragging: pane.classList.contains('dragging'),
      left: pane.scrollLeft, top: pane.scrollTop, selection: String(document.getSelection() ?? '') };
    g.closeZoom(); g.remove();
    return out;
  });
  check(`a real click magnifies the zoomed photo (${before.magnified})`, before.magnified);
  check(`a real mouse drag moves it by the drag (${before.left},${before.top} → ${after.left},${after.top})`,
    Math.abs(after.left - before.left - 60) <= 2 && Math.abs(after.top - before.top - 40) <= 2);
  check(`…without toggling the magnification or selecting text ("${after.selection}")`, after.magnified && !after.dragging && after.selection === '');
}

// ── b-gallery by touch on a phone: the strip still swipes, and a magnified zoom still pans (TASK-1055) ───────
// Both are the browser's own scrolling, which hiding the scrollbars must not take away; driven by real touch input.
{
  await load('light', { width: 390, height: 844, isMobile: true, hasTouch: true });
  const swipe = async (from, to) => {
    await page.touchscreen.touchStart(from.x, from.y);
    for (let i = 1; i <= 8; i++) await page.touchscreen.touchMove(from.x + (to.x - from.x) * i / 8, from.y + (to.y - from.y) * i / 8);
    await page.touchscreen.touchEnd();
    await new Promise((r) => setTimeout(r, 400));
  };
  // 30 photos: even as dots, a phone-width strip overflows, so there is something to swipe.
  const at = await page.evaluate(async () => {
    const square = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#acf"/></svg>');
    const g = document.createElement('b-gallery');
    g.style.cssText = 'display:block;width:340px';
    g.innerHTML = Array.from({ length: 30 }, (_, i) => `<img alt="Photo ${i + 1}" src="${square}">`).join('');
    document.body.prepend(g);
    await new Promise((r) => setTimeout(r, 200));
    const s = g.shadowRoot.querySelector('.thumbs').getBoundingClientRect();
    return { x: s.left + s.width * 0.8, y: s.top + s.height / 2, toX: s.left + s.width * 0.2 };
  });
  await swipe({ x: at.x, y: at.y }, { x: at.toX, y: at.y });
  const stripAfter = await page.evaluate(() => {
    const g = document.querySelector('b-gallery');
    return { left: g.shadowRoot.querySelector('.thumbs').scrollLeft, index: g.index, prevShown: !g.shadowRoot.querySelector('.strip-prev').hidden };
  });
  check(`on a phone a finger swipes the strip (scrolled ${Math.round(stripAfter.left)}px, image ${stripAfter.index})`, stripAfter.left > 20 && stripAfter.prevShown);

  const pane = await page.evaluate(async () => {
    const g = document.querySelector('b-gallery');
    g.openZoom();
    await new Promise((r) => setTimeout(r, 200));
    const p = g.shadowRoot.querySelector('.zoom-pane');
    const img = p.querySelector('.zoom-img').getBoundingClientRect();
    p.querySelector('.zoom-img').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: img.left + img.width / 2, clientY: img.top + img.height / 2 }));
    await new Promise((r) => setTimeout(r, 100));
    const b = p.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, left: p.scrollLeft, top: p.scrollTop, magnified: p.classList.contains('magnified') };
  });
  // Sideways: on a tall phone a square photo at twice the width is no taller than the pane, so only that way pans, and
  // Chrome locks a touch scroll to its main direction (a diagonal swipe that is mostly vertical moved nothing).
  await swipe({ x: pane.x + 120, y: pane.y + 10 }, { x: pane.x - 120, y: pane.y - 10 });
  const panned = await page.evaluate(() => {
    const g = document.querySelector('b-gallery');
    const p = g.shadowRoot.querySelector('.zoom-pane');
    const out = { left: p.scrollLeft, top: p.scrollTop, magnified: p.classList.contains('magnified') };
    g.closeZoom(); g.remove();
    return out;
  });
  check(`on a phone a finger pans the magnified zoom (${Math.round(pane.left)},${Math.round(pane.top)} → ${Math.round(panned.left)},${Math.round(panned.top)})`,
    pane.magnified && panned.magnified && panned.left > pane.left + 20);
}

// ── b-kanban stacked at phone width (TASK-950, FEATURE-022 D6/D20) ───────────────────────────────────────────
// A board that opts in with stackBelow stacks on a 390px phone, in light and dark: one column per row and nothing
// wider than the screen. Its own width decides, so the page is measured as a whole, not only the board.
for (const theme of ['light', 'dark']) {
  await load(theme, { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const k = await page.evaluate(async () => {
    const kb = document.createElement('b-kanban');
    kb.style.display = 'block';
    document.body.prepend(kb);
    kb.setConfig({ stackBelow: '44rem', laneLayout: 'rows', defaultLane: 'normal',
      lanes: [{ id: 'critical', label: 'Critical' }, { id: 'normal', label: 'Normal' }],
      columns: [{ id: 'todo', label: 'To do' }, { id: 'doing', label: 'In progress' }, { id: 'done', label: 'Done', lanes: [] }],
      cards: [{ id: 'a', columnId: 'todo', laneId: 'critical', title: 'A card with a fairly long title that wraps' }, { id: 'b', columnId: 'doing', title: 'B' }] });
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    const cols = [...kb.shadowRoot.querySelectorAll('.board > .column')];
    const out = { stacked: kb.hasAttribute('stacked'), cols: cols.length, widest: Math.round(Math.max(...cols.map((c) => c.getBoundingClientRect().right))),
      vw: window.innerWidth, pageScroll: document.documentElement.scrollWidth - window.innerWidth };
    kb.remove();
    return out;
  });
  check(`${theme} 390px: a stackBelow kanban stacks with nothing wider than the screen (${JSON.stringify(k)})`,
    k.stacked && k.cols === 3 && k.widest <= k.vw && k.pageScroll <= 0);
}

// ── 9. The touch-target token means 44px under the shipped reset (Birko TASK-601) ─────────────────────────
// tokens.css documented --b-control-min-height-lg as "44px — touch targets", but reset.css sets a 14px root, so
// 2.75rem computed 38.5px in every app that adopts both. It is max(2.75rem, 44px) now: 44px at a 14px or 16px root,
// more when the root grows. -sm and the default stay plain rem (24.5px / 33.25px here), so no dense grid or form
// moves; their comments now say those numbers. A size="lg" input and stepper reach 44px on a desktop pointer too.
await emulatePointer('fine');
const tok = await page.evaluate(async () => {
  const probe = document.createElement('div');
  document.body.appendChild(probe);
  const px = (n) => { probe.style.height = `var(${n})`; return parseFloat(getComputedStyle(probe).height); };
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const out = { root, sm: px('--b-control-min-height-sm'), md: px('--b-control-min-height'), lg: px('--b-control-min-height-lg') };
  // A user who enlarges the root: the floor must not cap it.
  document.documentElement.style.fontSize = '20px';
  out.lgAt20 = px('--b-control-min-height-lg');
  document.documentElement.style.fontSize = '';
  const host = document.createElement('div');
  host.innerHTML = '<b-input size="lg"></b-input><b-qty-stepper size="lg"></b-qty-stepper>';
  document.body.appendChild(host);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  out.inputLg = host.querySelector('b-input').shadowRoot.querySelector('input').getBoundingClientRect().height;
  out.stepperLg = host.querySelector('b-qty-stepper').getBoundingClientRect().height;
  host.remove();
  probe.remove();
  return out;
});
check(`--b-control-min-height-lg is 44px under the shipped ${tok.root}px root (${tok.lg}px; it was 38.5)`, tok.root === 14 && tok.lg === 44);
check(`...and still grows with the root (${tok.lgAt20}px at a 20px root)`, tok.lgAt20 === 55);
check(`-sm and the default do not move (${tok.sm}px / ${tok.md}px)`, tok.sm === 24.5 && tok.md === 33.25);
check(`size="lg" b-input and b-qty-stepper reach 44px on a fine pointer (${tok.inputLg} / ${tok.stepperLg})`,
  tok.inputLg >= 44 && tok.stepperLg >= 44);

// ── 10. A primary tint exists in every theme, built from that theme's own primary (Birko TASK-671) ─────────
// danger / success / warning / info had --b-color-*-alpha-{bg,border}; primary did not, so Reps' offer card stayed
// neutral for want of a token. Each theme's pair is its own primary at the family's opacity (0.08 / 0.3 on light
// surfaces, 0.15 / 0.4 on dark): finstat's must be green, not the inherited light blue.
const parseRgba = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map((x) => Number(x.trim())); return { rgb: p.slice(0, 3).join(','), a: p[3] ?? 1 }; };
const hexRgb = (h) => { const x = h.replace('#', ''); return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)).join(','); };
for (const [theme, bgA, borderA] of [['light', 0.08, 0.3], ['dark', 0.15, 0.4], ['neon', 0.15, 0.4], ['finstat', 0.08, 0.3]]) {
  await load(theme, { width: 800, height: 600 });
  const t = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const g = (n) => cs.getPropertyValue(n).trim();
    return { primary: g('--b-color-primary'), bg: g('--b-color-primary-alpha-bg'), border: g('--b-color-primary-alpha-border'), info: g('--b-color-info-alpha-bg') };
  });
  const bg = parseRgba(t.bg), border = parseRgba(t.border), info = parseRgba(t.info);
  check(`${theme}: --b-color-primary-alpha-bg / -border are ${t.primary} at ${bgA} / ${borderA} (${t.bg || 'missing'} / ${t.border || 'missing'})`,
    !!bg && !!border && bg.rgb === hexRgb(t.primary) && border.rgb === hexRgb(t.primary) && bg.a === bgA && border.a === borderA
    && !!info && info.a === bgA);
}

check(`no page errors during the run (${pageErrors.length})`, pageErrors.length === 0);
if (pageErrors.length) for (const e of pageErrors) console.log(`  PAGEERROR: ${e}`);

await browser.close();
server.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n=== device-fix-check: ${results.length - failed.length}/${results.length} passed ===`);
if (failed.length) { for (const f of failed) console.log(`  FAIL ${f.name}`); process.exit(1); }
