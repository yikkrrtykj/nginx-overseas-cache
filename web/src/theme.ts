const key = 'overseas-cache.theme';
type Theme = 'dark' | 'light' | 'system';
const system = window.matchMedia('(prefers-color-scheme: dark)');

function preference(): Theme {
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'system' || saved === 'light') return saved;
  } catch { /* Storage can be unavailable in embedded browsers. */ }
  return 'dark';
}

let theme = preference();
function apply(): void {
  document.documentElement.dataset.theme = theme === 'system' ? (system.matches ? 'dark' : 'light') : theme;
}

export function initializeTheme(): void {
  apply();
  system.addEventListener('change', apply);
  const selector = document.getElementById('theme');
  if (!(selector instanceof HTMLSelectElement)) return;
  selector.value = theme;
  selector.addEventListener('change', () => {
    const next = selector.value;
    if (next !== 'dark' && next !== 'light' && next !== 'system') return;
    theme = next;
    try { localStorage.setItem(key, theme); } catch { /* Theme is still available for this page. */ }
    apply();
  });
}
