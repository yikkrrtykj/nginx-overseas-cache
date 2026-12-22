export type Page = 'overview' | 'configuration' | 'connections' | 'diagnostics';
const pages: readonly Page[] = ['overview', 'configuration', 'connections', 'diagnostics'];
const section = (id: string) => document.getElementById(id);
function locationRoute(): { page: Page; target?: HTMLElement } {
  const old = location.hash.slice(1);
  const fragment = old === 'advanced-diagnostics' ? 'diagnostics' : old;
  const direct = pages.find(page => page === fragment);
  if (direct) return { page: direct };
  const target = fragment && /^[a-z0-9-]+$/i.test(fragment) ? section(fragment) ?? undefined : undefined;
  const targetPage = target?.closest('[data-page]')?.id;
  return { page: pages.find(page => page === targetPage) ?? 'overview', target };
}
export function currentPage(): Page {
  return locationRoute().page;
}
function render(focus: boolean): void {
  const route = locationRoute();
  pages.forEach(page => {
    const pane = section(page);
    if (pane) pane.hidden = page !== route.page;
  });
  document.querySelectorAll<HTMLAnchorElement>('.main-nav a').forEach(link => {
    if (link.hash === '#' + route.page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (!focus && !route.target) return;
  const heading = section(route.page)?.querySelector('h1');
  if (route.target) {
    // Some rc.4 fragments address panels instead of headings.
    if (route.target.tabIndex < 0 && !route.target.hasAttribute('tabindex')) route.target.tabIndex = -1;
    route.target.focus({ preventScroll: true });
    route.target.scrollIntoView({ block: 'nearest' });
  } else {
    heading?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}
export function openPage(target: string): void {
  if (!/^[a-z0-9-]+$/i.test(target) || !section(target)) target = 'diagnostics';
  if (location.hash === '#' + target) render(true);
  else location.hash = target;
}
export function initializeNavigation(): void {
  render(false);
  window.addEventListener('hashchange', () => render(true));
  document.querySelector('.skip')?.addEventListener('click', event => {
    event.preventDefault();
    section('main')?.focus();
  });
  document.querySelector('.main-nav')?.addEventListener('click', event => {
    if (event.target instanceof HTMLAnchorElement && event.target.hash === location.hash) {
      event.preventDefault();
      render(true);
    }
  });
}
