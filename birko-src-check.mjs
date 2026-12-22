// Birko TASK-468 — which Birko\Web checkout a JS build resolves, for every way the two variables can be set.
// BIRKO_SRC is MSBuild's $(BirkoSrc), the FRAMEWORK checkout; BIRKO_WEB_SRC names the Web checkout. Before, the resolver
// took BIRKO_SRC as the Web checkout, so the value MSBuild needs (…/Framework) broke this build, and the error told you
// to set BIRKO_SRC to the Web checkout, which broke MSBuild. Each case runs resolveBirkoWeb() in its own process.
//
//   node birko-src-check.mjs        (exit 1 on any FAIL; needs the Birko/Framework and Birko/Web buckets side by side)
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const module = pathToFileURL(resolve(here, 'birko-src.mjs')).href;
const norm = (p) => p.replace(/[\\/]+$/, '').replaceAll('\\', '/');

// The buckets as this machine lays them out: the walk-up's answer is the Web bucket, the Framework one beside it.
const web = (() => {
  for (let d = here; d !== dirname(d); d = dirname(d)) {
    const c = resolve(d, 'Birko/Web');
    if (existsSync(resolve(c, 'Birko.Web.Core'))) return norm(c);
  }
  return null;
})();
const framework = web && norm(resolve(web, '..', 'Framework'));

const results = [];
const check = (name, ok) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

function run(env) {
  const clean = { ...process.env };
  delete clean.BIRKO_SRC;
  delete clean.BIRKO_WEB_SRC;
  const code = `import(${JSON.stringify(module)}).then((m) => { try { process.stdout.write('OK ' + m.resolveBirkoWeb()); }
    catch (e) { process.stdout.write('THROWS ' + e.message); } })`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...clean, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return out;
}

if (!web || !existsSync(framework)) {
  check('the Birko/Framework and Birko/Web buckets sit side by side (needed for this check)', false);
} else {
  check('nothing set: the walk-up finds Birko/Web', run({}) === `OK ${web}`);
  check('BIRKO_SRC = the Framework checkout (what MSBuild needs): the Web bucket beside it, not the Framework',
    run({ BIRKO_SRC: framework }) === `OK ${web}`);
  check('BIRKO_WEB_SRC = the Web checkout', run({ BIRKO_WEB_SRC: web }) === `OK ${web}`);
  check('BIRKO_WEB_SRC wins over BIRKO_SRC', run({ BIRKO_WEB_SRC: web, BIRKO_SRC: 'C:/nowhere' }) === `OK ${web}`);
  const wrong = run({ BIRKO_WEB_SRC: framework });
  check('BIRKO_WEB_SRC set to something that is not a Web checkout is an error naming BIRKO_WEB_SRC, not a quiet fallback',
    wrong.startsWith('THROWS BIRKO_WEB_SRC='));
  check('BIRKO_SRC = the Web checkout (the old use) still works, for the transition', run({ BIRKO_SRC: web }) === `OK ${web}`);
  check('BIRKO_SRC pointing at neither: never used as the Web checkout; the walk-up decides',
    run({ BIRKO_SRC: resolve(web, '..', '..') }) === `OK ${web}`);
}

const failed = results.filter((r) => !r.ok);
console.log(`birko-src-check: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
