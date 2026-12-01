// Birko TASK-603 — what a page's height is in each shell (loaded on /?fill=1 only). Three frames side by side:
//   1. BMobileAppShell: every page is the band between the bars, so a row pinned to the page's bottom sits on the band's.
//   2. A desktop shell (BAppShell, with a breadcrumb above the slot as Symbio has) and an ordinary page: as tall as its
//      content; the band scrolls, as a document.
//   3. The same shell and a `fill` page: the band, less the breadcrumb; its three panes scroll on their own.
import { define } from 'birko-web-core';
import { BMobileAppShell, BAppShell, BasePage, type Surface } from 'birko-web-shell';

const surfaces: Surface[] = [
  { id: 'today', route: '/', icon: '⌂', label: 'Today' },
  { id: 'log', route: '/log', icon: '≣', label: 'Log' },
  { id: 'me', route: '/me', icon: '☺', label: 'Me' },
];

class FpMobileShell extends BMobileAppShell {
  protected get brandName() { return 'Phone'; }
  protected getUserName() { return ''; }
  protected onSignOut() {}
  protected t(key: string) { return key; }
  protected get surfaces(): readonly Surface[] { return surfaces; }
}

class FpDesktopShell extends BAppShell {
  protected get brandName() { return 'Desktop'; }
  protected get storagePrefix() { return 'fill-preview'; }
  protected getUserName() { return ''; }
  protected t(key: string) { return key; }
  protected onSignOut() {}
  protected getRibbonTabs() { return []; }
  protected getActiveTabId() { return ''; }
  protected onTabChange() {}
  protected get showStatusBar() { return false; }
  protected get showCommandPalette() { return false; }
  protected override renderContent(): string {
    return super.renderContent().replace('<slot></slot>',
      '<div style="padding-bottom:8px;color:var(--b-text-muted);font-size:var(--b-text-sm)">Home / Restaurant / POS</div><slot></slot>');
  }
}

const items = (n: number, label: string) =>
  Array.from({ length: n }, (_, i) => `<div class="item">${label} ${i + 1}</div>`).join('');
const itemStyle = `.item { padding: 8px 10px; border-bottom: 1px solid var(--b-border); background: var(--b-bg); }`;

/** A phone screen: a list and an action row pinned to the bottom of the page. */
class FpSessionPage extends BasePage {
  protected get pageTitle() { return 'Session'; }
  protected renderContent() {
    return `<div class="list">${items(6, 'Set')}</div><div class="actions"><b-button>Rest</b-button><b-button variant="secondary">Skip</b-button></div>`;
  }
  static get styles() {
    return super.styles + itemStyle + `
      .base-page { display: flex; flex-direction: column; min-height: 100%; }
      .list { flex: 1; }
      .actions { position: sticky; bottom: 0; display: flex; gap: 8px; padding: 10px; background: var(--b-bg-elevated); border-top: 1px solid var(--b-border); }`;
  }
}

/** An ordinary back-office page: as tall as its content. */
class FpListPage extends BasePage {
  protected get pageTitle() { return 'Orders'; }
  protected renderContent() { return `<div>${items(4, 'Order')}</div>`; }
  static get styles() { return super.styles + itemStyle; }
}

/** An app screen on desktop: fills the band, its panes scroll. */
class FpPosPage extends BasePage {
  protected get pageTitle() { return 'POS (fill)'; }
  protected get fill() { return true; }
  protected renderContent() {
    return `<div class="body"><div class="pane">${items(30, 'Table')}</div><div class="pane">${items(40, 'Dish')}</div><div class="pane">${items(12, 'Cart line')}</div></div>`;
  }
  static get styles() {
    return super.styles + itemStyle + `
      .body { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 1.4fr 1fr; gap: 8px; }
      .pane { overflow: auto; border: 1px solid var(--b-border); border-radius: 6px; }`;
  }
}

define('fp-mobile-shell', FpMobileShell);
define('fp-desktop-shell', FpDesktopShell);
define('fp-session-page', FpSessionPage);
define('fp-list-page', FpListPage);
define('fp-pos-page', FpPosPage);

const frame = (title: string, w: number, h: number, inner: string) => `
  <figure style="margin:0;display:flex;flex-direction:column;gap:6px">
    <figcaption style="font:600 13px/1.3 system-ui">${title}</figcaption>
    <div style="width:${w}px;height:${h}px;border:2px solid #888;border-radius:8px;overflow:hidden">${inner}</div>
  </figure>`;

const host = document.createElement('div');
host.id = 'fill-preview';
host.style.cssText = 'position:fixed;inset:0;z-index:99999;overflow:auto;background:var(--b-bg-secondary);padding:16px;display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start';
host.innerHTML =
  frame('1. Phone: every page is the band', 320, 560,
    '<fp-mobile-shell style="height:100%"><div><fp-session-page></fp-session-page></div></fp-mobile-shell>')
  + frame('2. Desktop, ordinary page: content height', 560, 420,
    '<fp-desktop-shell style="height:100%"><fp-list-page></fp-list-page></fp-desktop-shell>')
  + frame('3. Desktop, fill page: the band, panes scroll', 560, 420,
    '<fp-desktop-shell style="height:100%"><fp-pos-page></fp-pos-page></fp-desktop-shell>');
document.body.prepend(host);
