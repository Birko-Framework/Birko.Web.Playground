// Resolves the Birko\Web checkout, once, for everything in this project that needs it.
//
// `build.js` owned this and was the only caller, until `theme-roundtrip-check.mjs` needed to bundle a
// throwaway consumer against the same framework sources. Copying six lines of walk-up into the second
// caller is how two resolvers end up disagreeing about which checkout is being tested — the exact
// shape this family keeps recording — so it lives here and both import it.
//
// Order (Birko TASK-468): BIRKO_WEB_SRC, the Web checkout; else the Web bucket beside BIRKO_SRC, which is MSBuild's
// $(BirkoSrc) and names the FRAMEWORK checkout (so CI's BIRKO_SRC=<...>/Framework serves this build too); else a walk up
// from this file looking for a `Birko/Web` bucket. Never a machine-specific path: this file is committed.
// birko-src-check.mjs runs every combination.
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function resolveBirkoWeb() {
  const norm = (p) => p.replace(/[\\/]+$/, '').replaceAll('\\', '/');
  const isWeb = (p) => existsSync(resolve(p, 'Birko.Web.Core'));
  // BIRKO_WEB_SRC names the Web checkout. Set but wrong is an error, not a quiet fall-through to another checkout.
  const web = process.env.BIRKO_WEB_SRC;
  if (web) {
    if (isWeb(web)) return norm(web);
    throw new Error(`BIRKO_WEB_SRC=${web} is not a Birko\\Web checkout (it has no Birko.Web.Core).`);
  }
  // BIRKO_SRC is MSBuild's $(BirkoSrc): the FRAMEWORK checkout. Here it helps only through the Web bucket beside it,
  // or, for the transition, when it still names a Web checkout itself (TASK-468). A Framework path is never used as Web.
  const src = process.env.BIRKO_SRC;
  if (src) {
    if (isWeb(src)) {
      console.warn('BIRKO_SRC names the Birko\\Web checkout here; set BIRKO_WEB_SRC instead (BIRKO_SRC is the Framework checkout, for MSBuild).');
      return norm(src);
    }
    const beside = resolve(src, '..', 'Web');
    if (isWeb(beside)) return norm(beside);
  }
  for (let d = __dirname; d !== dirname(d); d = dirname(d)) {
    const candidate = resolve(d, 'Birko/Web');
    if (isWeb(candidate)) return norm(candidate);
  }
  throw new Error('Cannot locate Birko\\Web. Set BIRKO_WEB_SRC to the Web checkout (BIRKO_SRC is the Framework checkout, for MSBuild).');
}

/**
 * The full alias map the playground bundles with.
 *
 * A real consumer imports a subset, which is why `theme-roundtrip-check.mjs` passes the whole map and
 * lets esbuild bundle only what its entry reaches — the same thing that happens in a consumer's own
 * build, rather than a hand-trimmed map that could drift from the one under test.
 */
export function birkoAliases(src = resolveBirkoWeb()) {
  return {
    'birko-web-core':          `${src}/Birko.Web.Core/src/index.ts`,
    'birko-web-core/base':     `${src}/Birko.Web.Core/src/base/index.ts`,
    'birko-web-core/state':    `${src}/Birko.Web.Core/src/state/index.ts`,
    'birko-web-core/http':     `${src}/Birko.Web.Core/src/http/index.ts`,
    'birko-web-core/router':   `${src}/Birko.Web.Core/src/router/index.ts`,
    'birko-web-core/i18n':     `${src}/Birko.Web.Core/src/i18n/index.ts`,
    'birko-web-core/offline':  `${src}/Birko.Web.Core/src/offline/index.ts`,
    'birko-web-components':            `${src}/Birko.Web.Components/src/index.ts`,
    'birko-web-components/inputs':     `${src}/Birko.Web.Components/src/inputs/index.ts`,
    'birko-web-components/layout':     `${src}/Birko.Web.Components/src/layout/index.ts`,
    'birko-web-components/data':       `${src}/Birko.Web.Components/src/data/index.ts`,
    'birko-web-components/feedback':   `${src}/Birko.Web.Components/src/feedback/index.ts`,
    'birko-web-components/dialogs':    `${src}/Birko.Web.Components/src/dialogs/index.ts`,
    'birko-web-components/nav':        `${src}/Birko.Web.Components/src/nav/index.ts`,
    'birko-web-components/command':    `${src}/Birko.Web.Components/src/command/index.ts`,
    'birko-web-components/form-utils': `${src}/Birko.Web.Components/src/form-utils/index.ts`,
    'birko-web-shell':       `${src}/Birko.Web.Shell/src/index.ts`,
  };
}
