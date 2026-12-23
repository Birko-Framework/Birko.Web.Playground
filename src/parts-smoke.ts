// Birko TASK-1117 (the ::part convention, decided in TASK-106): every part the Components README lists exists on its
// component, so a refactor that drops or renames one fails here instead of silently unstyling a consumer's page. And
// the reach the README documents: a ::part rule in the styles of the element that renders the component (a page's own
// shadow root) applies; the same rule in the document stylesheet does not, since ::part crosses one boundary.
// A new part is added here and to the README together.
import type { BSortableList } from 'birko-web-components';

void (async () => {
  const results: string[] = [];
  const check = (name: string, ok: boolean) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  const tick = () => new Promise((r) => setTimeout(r, 40));

  // The README's table, as data: component, how to render it so every part exists, the parts.
  const LISTED: [string, string, (el: HTMLElement) => void, string[]][] = [
    ['b-sortable-list', '<b-sortable-list></b-sortable-list>',
      (el) => (el as unknown as BSortableList).setItems([{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]),
      ['scroll', 'items', 'empty', 'row', 'handle', 'remove']],
    ['b-carousel', '<b-carousel label="Slides"><div>1</div><div>2</div></b-carousel>', () => {}, ['arrow', 'prev', 'next']],
    ['b-level-meter', '<b-level-meter level="0.5"></b-level-meter>', () => {}, ['meter']],
    ['b-sidebar', '<b-sidebar><span slot="brand">B</span></b-sidebar>', () => {}, ['brand']],
  ];

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:600px;opacity:0;pointer-events:none;';
  document.body.appendChild(host);
  try {
    for (const [tag, html, setup, parts] of LISTED) {
      host.innerHTML = html;
      const el = host.querySelector<HTMLElement>(tag)!;
      await customElements.whenDefined(tag);
      await tick();
      setup(el);
      await tick();
      const missing = parts.filter((p) => !el.shadowRoot?.querySelector(`[part~="${p}"]`));
      check(`${tag}: every listed part exists (${parts.join(', ')}${missing.length ? `; missing ${missing.join(', ')}` : ''})`, missing.length === 0);
    }

    // The documented reach, on a listed part: a page-shaped host's own styles reach it, the document stylesheet does not.
    class PartsProbePage extends HTMLElement {
      constructor() {
        super();
        this.attachShadow({ mode: 'open' }).innerHTML =
          '<style>b-level-meter::part(meter) { outline: 3px dotted rgb(255, 0, 0); }</style><b-level-meter level="0.5"></b-level-meter>';
      }
    }
    if (!customElements.get('parts-probe-page')) customElements.define('parts-probe-page', PartsProbePage);
    const docRule = document.createElement('style');
    docRule.textContent = 'b-level-meter::part(meter) { outline-color: rgb(0, 0, 255); }';
    document.head.appendChild(docRule);
    host.innerHTML = '<parts-probe-page></parts-probe-page>';
    await tick();
    const meter = host.querySelector('parts-probe-page')!.shadowRoot!.querySelector('b-level-meter')!.shadowRoot!.querySelector<HTMLElement>('[part~="meter"]');
    const cs = meter ? getComputedStyle(meter) : null;
    check(`a ::part rule in the rendering page's own styles reaches the part (outline ${cs?.outlineStyle ?? 'no part'})`, cs?.outlineStyle === 'dotted');
    check(`the document stylesheet does not reach it inside a page (colour ${cs?.outlineColor ?? '-'}; blue would mean it did)`,
      !!cs && cs.outlineColor === 'rgb(255, 0, 0)');
    docRule.remove();
  } catch (e) {
    check(`unexpected throw: ${(e as Error).message}`, false);
  } finally {
    host.remove();
  }

  const passed = results.filter((r) => r.startsWith('PASS')).length;
  console.log(`[playground] parts-smoke: ${passed}/${results.length} passed`);
  for (const r of results) console.log(`[playground] parts-smoke ${r}`);
})();
