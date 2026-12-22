import { request, type Diagnostics, type Status, type Traffic } from './api.js';
import { button, element, message, write } from './components.js';
import { initializeConfiguration } from './configuration.js';
import { renderConnections } from './connections.js';
import { renderHealth } from './diagnostics.js';
import { durationLabel } from './format.js';
import { currentPage, initializeNavigation } from './navigation.js';
import { initializeTheme } from './theme.js';
import { renderTraffic } from './traffic.js';

function renderStatus(data: Status | undefined, reason: string, configured?: boolean): void {
  const available = data?.available === true && configured !== false;
  const metrics: Record<string, number | undefined> = {
    'local-clients': data?.localClients, 'upstream-connections': data?.upstreamConnections,
    'active-groups': data?.activeHubs, 'acknowledged': data?.acknowledgedClients, saved: data?.savedUpstreamConnections,
    reconnects: data?.version === 2 ? data.reconnects : undefined,
    'slow-clients': data?.version === 2 ? data.slowDisconnects : undefined,
    overflows: data?.version === 2 ? data.queueOverflows : undefined,
    goroutines: data?.version === 2 ? data.goroutines : undefined,
  };
  for (const [id, value] of Object.entries(metrics)) write(id, available ? value : undefined);
  const growth = data?.quality?.recentGrowth ?? [];
  for (const [id, counter] of [['reconnects', 'reconnects'], ['slow-clients', 'slowDisconnects'], ['overflows', 'queueOverflows']] as const) {
    element(id, HTMLElement).dataset.growth = String(available && growth.includes(counter));
  }
  write('uptime', available ? durationLabel(data?.uptimeSeconds) : undefined);
  element('metrics', HTMLElement).setAttribute('aria-busy', 'false');
  renderConnections(data,reason,configured);
}
let activePoll: AbortController | undefined;
let rendererConfigured: boolean | undefined;
let trafficStale = false;
let queuedTrafficPoll = false;
async function poll(includeTraffic = currentPage() === 'overview'): Promise<void> {
  if (activePoll || document.visibilityState === 'hidden') return;
  const attempt = new AbortController();
  activePoll = attempt;
  const refresh = button('refresh');
  refresh.disabled = true;
  const signal = (ms: number) => AbortSignal.any([attempt.signal, AbortSignal.timeout(ms)]);
  try {
    const [status, traffic, system] = await Promise.allSettled([
      request<{ status: Status }>('status', undefined, signal(5000)),
      includeTraffic ? request<{ traffic: Traffic }>('traffic', undefined, signal(5000)) : Promise.resolve(undefined),
      request<{ diagnostics: Diagnostics }>('diagnostics', undefined, signal(4000)),
    ]);
    if (attempt.signal.aborted) return;
    const connection = status.status === 'fulfilled' ? status.value.status : undefined;
    const diagnostics = system.status === 'fulfilled' ? system.value.diagnostics : undefined;
    rendererConfigured = diagnostics?.rendererConfigured ?? rendererConfigured;
    renderStatus(connection, status.status === 'rejected' ? message(status.reason) : '', rendererConfigured);
    if (includeTraffic) {
      trafficStale = false;
      if (traffic.status === 'fulfilled' && traffic.value) {
        renderTraffic(traffic.value.traffic, '', rendererConfigured);
      } else if (traffic.status === 'rejected') {
        renderTraffic(undefined, message(traffic.reason));
      }
    } else {
      trafficStale = true;
    }
    const allDown = includeTraffic
      ? status.status === 'rejected' && traffic.status === 'rejected'
      : status.status === 'rejected';
    renderHealth(diagnostics, connection, allDown);
  } finally {
    activePoll = undefined;
    refresh.disabled = false;
    if (attempt.signal.aborted && document.visibilityState === 'visible') {
      const retryTraffic = includeTraffic || trafficStale;
      if (retryTraffic) queuedTrafficPoll = false;
      void poll(retryTraffic);
    } else if (queuedTrafficPoll && document.visibilityState === 'visible') {
      queuedTrafficPoll = false;
      void poll(true);
    }
  }
}
initializeTheme();
initializeNavigation();
button('refresh').addEventListener('click', () => void poll(true));
void poll(true);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void poll();
  else activePoll?.abort();
});
window.addEventListener('hashchange', () => {
  if (currentPage() === 'overview' && trafficStale) {
    if (activePoll) queuedTrafficPoll = true;
    else void poll(true);
  }
});
window.setInterval(() => void poll(), 3000);
initializeConfiguration();
