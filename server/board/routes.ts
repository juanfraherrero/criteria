// Both mounts serve the same bundle. Keep API and page links rooted at the active mount.
export function address(path: string) {
  return '/' + location.pathname.split('/')[1] + '/' + path;
}

export function route() {
  return (
    location.pathname.slice(address('').length).replace(/\/$/, '') || 'impact'
  );
}

export const impactUrl = (org?: string) =>
  address('impact') + (org ? '?' + new URLSearchParams({ org }) : '');
export const featureUrl = (code: string) =>
  address('features/' + encodeURIComponent(code));
export const runUrl = (
  run: { id: string },
  mode: 'turns' | 'conversation' | 'events' = 'turns',
) => address('traces/' + encodeURIComponent(run.id) + '/' + mode);
export const insightsUrl = (tab: string, repo: string) =>
  address(tab === 'insights' ? 'insights' : 'insights/' + tab) +
  '?' +
  new URLSearchParams({ repo });

export function installNavigation(render: () => void) {
  history.scrollRestoration = 'manual';
  window.addEventListener('popstate', render);
  document.addEventListener('click', (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    const a = (event.target as Element).closest('a[href]');
    if (!a || a.hasAttribute('target') || a.hasAttribute('download')) return;
    const href = a.getAttribute('href')!;
    if (!href.startsWith(address(''))) return;
    event.preventDefault();
    if (href === location.pathname + location.search) return;
    history.pushState(null, '', href);
    render();
  });
}
