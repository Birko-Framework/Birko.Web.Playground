// Headless check for Birko TASK-1026: the date pickers name months and days in the app's locale.
//
// b-date-picker, b-datetime-picker and b-date-range-picker took their names from English arrays unless the app called
// their static setLocale() or set label-months / label-days, so an app switched to Slovak still showed "January" and
// "Mo Tu We". They now come from Intl in getI18n().locale, capitalized, two-letter day headers, Monday first, and the
// month grid uses Intl's short forms (Czech June / July are "Čvn" / "Čvc", which three letters of the long names could
// not tell apart). English is unchanged; setLocale and the label-* attributes still win.
//
// It switches the global locale, which would disturb the smoke suites running in verify.mjs's page, hence its own page.
// Run: node build.js && node date-picker-locale-check.mjs [chrome|firefox]      (exit 0 = all pass, 1 = a FAIL)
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

const results = [];
const check = (name, ok) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const eq = (name, got, want) => check(`${name} (${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want));

const NAMES = {
  en: {
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    short: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    days: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
  },
  sk: {
    months: ['Január', 'Február', 'Marec', 'Apríl', 'Máj', 'Jún', 'Júl', 'August', 'September', 'Október', 'November', 'December'],
    short: ['Jan', 'Feb', 'Mar', 'Apr', 'Máj', 'Jún', 'Júl', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec'],
    days: ['Po', 'Ut', 'St', 'Št', 'Pi', 'So', 'Ne'],
  },
  cs: {
    months: ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'],
    short: ['Led', 'Úno', 'Bře', 'Dub', 'Kvě', 'Čvn', 'Čvc', 'Srp', 'Zář', 'Říj', 'Lis', 'Pro'],
    days: ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'],
  },
};

const engine = process.argv[2] ?? 'chrome'; // also: node date-picker-locale-check.mjs firefox (browsers ship their own ICU data)
const browser = await launchBrowser({ browser: engine, headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
await page.goto(`http://localhost:${port}/`, { waitUntil: 'networkidle0' });
await new Promise((r) => setTimeout(r, 400));

await page.evaluate(() => {
  const host = document.createElement('div');
  host.id = 'dpl-fixture';
  host.innerHTML = `
    <b-date-picker id="dpl-date" label="Date"></b-date-picker>
    <b-datetime-picker id="dpl-datetime" label="Date and time"></b-datetime-picker>
    <b-date-range-picker id="dpl-range" label="Range" months-visible="1"></b-date-range-picker>
    <b-date-picker id="dpl-custom" label="Custom" label-months='["M1","M2","M3","M4","M5","M6","M7","M8","M9","M10","M11","M12"]'
      label-days='["d1","d2","d3","d4","d5","d6","d7"]'></b-date-picker>`;
  document.body.append(host);
});
await new Promise((r) => setTimeout(r, 200));

/** What a picker shows: its header month (the word before the year) and its day headers. */
const read = (id) => page.evaluate((id) => {
  const root = document.getElementById(id).shadowRoot;
  const header = root.querySelector('.dp-header-label, .drp-month-label')?.textContent?.trim() ?? '';
  return {
    month: header.replace(/\s+\d{4}$/, ''),
    days: [...root.querySelectorAll('.dp-day-header, .drp-day-header')].map((d) => d.textContent.trim()),
  };
}, id);

/** The month grid of a single picker: open it on the header and read the twelve buttons. */
const monthGrid = (id) => page.evaluate(async (id) => {
  const el = document.getElementById(id);
  el.shadowRoot.querySelector('.dp-header-label[data-nav="month-picker"]').click();
  await new Promise((r) => setTimeout(r, 50));
  const names = [...el.shadowRoot.querySelectorAll('.dp-month')].map((b) => b.textContent.trim());
  el.remove(); // a fresh element per locale: the grid is the element's own state
  return names;
}, id);

const switchTo = async (locale) => {
  await page.evaluate((locale) => document.querySelector('#pg-ribbon')
    .dispatchEvent(new CustomEvent('item-click', { detail: { itemId: `locale:${locale}` } })), locale);
  const want = NAMES[locale].days[0];
  for (let i = 0; i < 40 && (await read('dpl-date')).days[0] !== want; i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 50));
};

const addGridPicker = (id) => page.evaluate((id) => {
  const el = document.createElement('b-date-picker');
  el.id = id;
  document.getElementById('dpl-fixture').append(el);
}, id);

const thisMonth = new Date().getMonth();
for (const locale of ['en', 'sk', 'cs', 'en']) {
  if (locale !== 'en' || results.length) await switchTo(locale);
  const want = NAMES[locale];
  for (const id of ['dpl-date', 'dpl-datetime', 'dpl-range']) {
    const got = await read(id);
    eq(`${locale}: ${id} day headers`, got.days, want.days);
    eq(`${locale}: ${id} month header`, got.month, want.months[thisMonth]);
  }
  await addGridPicker(`dpl-grid-${locale}`);
  await new Promise((r) => setTimeout(r, 50));
  eq(`${locale}: the month grid`, await monthGrid(`dpl-grid-${locale}`), want.short);

  const custom = await read('dpl-custom');
  eq(`${locale}: label-days still wins`, custom.days, ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7']);
  eq(`${locale}: label-months still wins`, custom.month, `M${thisMonth + 1}`);
}

// setLocale() still wins over the app's locale, and clearing it falls back to the app's locale again.
await switchTo('sk');
const viaSetLocale = await page.evaluate(async () => {
  const BDatePicker = customElements.get('b-date-picker');
  BDatePicker.setLocale({ days: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] });
  const el = document.createElement('b-date-picker');
  document.getElementById('dpl-fixture').append(el);
  await new Promise((r) => setTimeout(r, 50));
  const days = [...el.shadowRoot.querySelectorAll('.dp-day-header')].map((d) => d.textContent.trim());
  BDatePicker.setLocale({});
  el.remove();
  return days;
});
eq('sk: BDatePicker.setLocale({ days }) still wins', viaSetLocale, ['a', 'b', 'c', 'd', 'e', 'f', 'g']);

// Names the app supplied keep the month grid's old rule, their first three letters.
await page.evaluate(() => {
  const el = document.createElement('b-date-picker');
  el.id = 'dpl-grid-supplied';
  el.setAttribute('label-months', JSON.stringify(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot',
    'Golf', 'Hotel', 'India', 'Juliett', 'Kilo', 'Lima']));
  document.getElementById('dpl-fixture').append(el);
});
await new Promise((r) => setTimeout(r, 50));
eq('sk: a supplied label-months gives the grid its first three letters', await monthGrid('dpl-grid-supplied'),
  ['Alp', 'Bra', 'Cha', 'Del', 'Ech', 'Fox', 'Gol', 'Hot', 'Ind', 'Jul', 'Kil', 'Lim']);
await switchTo('en');

check(`no page errors (${pageErrors.join(' | ')})`, pageErrors.length === 0);

await browser.close();
server.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\ndate-picker-locale-check (${engine}): ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
