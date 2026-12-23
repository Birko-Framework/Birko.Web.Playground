// TASK-725 follow-up — a component's .sr-only text is position: absolute, so without a positioned ancestor inside the
// component its containing block lies OUTSIDE any scroll container the page puts it in. It then neither scrolls nor
// clips with that container, and it stretches the document instead: a FinStat tester page in BAppShell's scrolling
// main got a second, window-level scrollbar from b-json-diff (document 1524px tall in a 609px window).
//
// Measured behaviour, not the style: each .sr-only must move by exactly the container's scroll. The outer host is
// position: fixed on purpose — it is a positioned ancestor outside the scroller, so a component that provides no
// containing block of its own fails here as it does in an app shell.
import type { BJsonDiff, BKanban, BTabs } from 'birko-web-components';

void (async () => {
  const results: string[] = [];
  const check = (name: string, ok: boolean) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  const tick = () => new Promise((r) => setTimeout(r, 30));

  const cases: [string, (el: HTMLElement) => void][] = [
    ['b-json-diff', (el) => (el as BJsonDiff).setData({ a: 1, b: { c: 2 } }, { a: 2, b: { c: 3 }, n: 1 })],
    ['b-tabs', (el) => (el as BTabs).setTabs([{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }])],
    ['b-carousel', (el) => { el.innerHTML = '<div>1</div><div>2</div>'; }],
    // TASK-726: these four did not stretch the page only by luck (Chrome leaves out the shared rule's empty margin box,
    // Firefox a clipped box), but their hidden text did not scroll, and a focused b-rating radio was never scrolled
    // into view (below).
    ['b-kanban', (el) => (el as BKanban).setConfig({ columns: [{ id: 'c', label: 'C' }], cards: [{ id: 'k', columnId: 'c', title: 'Card' }] })],
    ['b-qty-stepper', () => {}],
    ['b-rating', (el) => el.setAttribute('label', 'Score')],
    ['b-gallery', (el) => { el.innerHTML = '<img alt="1" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><img alt="2" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'; }],
  ];

  try {
    for (const [tag, setup] of cases) {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:600px;opacity:0;pointer-events:none;';
      const scroller = document.createElement('div');
      scroller.style.cssText = 'height:200px;overflow-y:auto;';
      scroller.innerHTML = `<div style="height:400px"></div><${tag}></${tag}>`;
      host.appendChild(scroller);
      document.body.appendChild(host);
      await tick();
      const el = scroller.querySelector<HTMLElement>(tag)!;
      setup(el);
      await tick();
      const hidden = [...(el.shadowRoot?.querySelectorAll<HTMLElement>('.sr-only') ?? [])];
      if (hidden.length === 0) {
        check(`${tag}: renders an .sr-only to measure`, false);
        host.remove();
        continue;
      }
      const before = hidden.map((h) => h.getBoundingClientRect().top);
      scroller.scrollTop = 150;
      const moved = scroller.scrollTop;
      const after = hidden.map((h) => h.getBoundingClientRect().top);
      const shifts = after.map((t, i) => Math.round(before[i] - t));
      check(`${tag}: ${hidden.length} .sr-only scroll with their container (scrolled ${moved}, moved ${shifts.join(',')})`,
        moved > 0 && shifts.every((s) => s === moved));
      host.remove();
    }

    // A focused .sr-only must be scrolled into view with its container: Tab to a b-rating out of view in a scrolling
    // main focused its radio and left the container where it was (TASK-726, both engines, measured with real keys).
    // Asked through scrollIntoView, the scroll that focus performs: focus() itself is refused while another smoke on
    // this page has a modal open (the rest of the document is inert), which made the check pass or fail by timing.
    {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:600px;opacity:0;pointer-events:none;';
      const scroller = document.createElement('div');
      scroller.style.cssText = 'height:200px;overflow-y:auto;';
      scroller.innerHTML = '<div style="height:1500px"></div><b-rating label="Score" value="2"></b-rating>';
      host.appendChild(scroller);
      document.body.appendChild(host);
      await tick();
      const rating = scroller.querySelector<HTMLElement>('b-rating')!;
      rating.shadowRoot?.querySelector<HTMLInputElement>('input:checked')?.scrollIntoView({ block: 'nearest' });
      await tick();
      const box = rating.getBoundingClientRect(), sb = scroller.getBoundingClientRect();
      check(`b-rating: bringing its radio into view scrolls the container to it (scrollTop ${scroller.scrollTop}, top ${Math.round(box.top - sb.top)} of 200)`,
        scroller.scrollTop > 1000 && box.bottom > sb.top && box.top < sb.bottom);
      host.remove();
    }
  } catch (e) {
    check(`unexpected throw: ${(e as Error).message}`, false);
  }

  const passed = results.filter((r) => r.startsWith('PASS')).length;
  console.log(`[playground] sr-only-contain-smoke: ${passed}/${results.length} passed`);
  for (const r of results) console.log(`[playground] sr-only-contain-smoke ${r}`);
})();
