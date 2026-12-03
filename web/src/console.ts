import { request, type DiagnosticPoint, type Diagnostics, type HealthAlert, type Group, type State, type Status, type Traffic } from './api.js';
import { button, description, dialog, element, message, node, state, write } from './components.js';
import { initializeConfiguration } from './configuration.js';

const dashes = '—';
const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' });
const cacheKeys = ['HIT', 'MISS', 'BYPASS', 'STALE', 'EXPIRED', 'UPDATING', 'REVALIDATED'];
let lastDiagnostics: Diagnostics | undefined;
let lastReceipt = 0;

function timeLabel(value: string | undefined): string {
  if (!value || value.startsWith('0001-')) return dashes;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? timeFormat.format(time) : dashes;
}
function byteLabel(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB';
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MiB';
  return (bytes / 1024 ** 3).toFixed(2) + ' GiB';
}
function durationLabel(seconds: number | undefined): string {
  if (seconds === undefined) return dashes;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return hours + 'h ' + minutes + 'm ' + seconds % 60 + 's';
}
function inspect(group: Group): void {
  element('group-details', HTMLElement).replaceChildren(
    description('来源', group.origin || dashes),
    description('频道', group.channel || dashes),
    description('模式', group.mode || dashes),
    description('Token 指纹', group.tokenId || dashes),
    description('连接持续时间', durationLabel(group.upstreamConnected ? group.connectedSeconds : undefined)),
    description('连接代次', group.generation ?? dashes),
    description('队列深度', group.queuedMessages ?? dashes),
  );
  dialog('inspector').showModal();
}
function groupRow(group: Group, version: number): HTMLTableRowElement {
  const row = node('tr');
  const identity = node('td');
  const open = node('button', group.origin || '未知来源', 'link mono');
  open.type = 'button';
  open.addEventListener('click', () => inspect(group));
  identity.append(open, node('span', group.channel || dashes, 'secondary mono'));
  const connection = node('td');
  const badge = node('span', undefined, 'status');
  if (group.upstreamReady) state(badge, 'healthy', '已握手');
  else if (group.upstreamConnected) state(badge, 'degraded', '握手中');
  else state(badge, 'degraded', '等待上游');
  connection.append(badge);
  row.append(identity, node('td', group.mode || dashes, 'mono'), connection,
    node('td', group.acknowledgedClients + ' / ' + group.localClients, 'num'),
    node('td', version < 2 ? dashes : (group.queuedMessages ?? 0), 'num'),
    node('td', version < 2 ? dashes : (group.reconnects ?? 0), 'num'));
  return row;
}
function refreshRows(list: HTMLElement, groups: Group[], version: number, reason: string): void {
  const signature = groups.length ? JSON.stringify([version, groups]) : reason;
  if (list.dataset.signature === signature) return;
  // Keep an operator's focused inspector trigger stable during polling.
  if (list.contains(document.activeElement)) return;
  list.dataset.signature = signature;
  if (groups.length) {
    list.replaceChildren(...groups.map(group => groupRow(group, version)));
    return;
  }
  const row = node('tr');
  const cell = node('td', reason, 'empty');
  cell.colSpan = 6;
  row.append(cell);
  list.replaceChildren(row);
}
function renderStatus(data: Status | undefined, reason = ''): void {
  const available = data?.available === true;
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
    element(id, HTMLElement).dataset.growth = String(growth.includes(counter));
  }
  write('uptime', available ? durationLabel(data.uptimeSeconds) : undefined);
  write('connections-description', data?.message ?? reason);
  const tone: State = data?.state ?? 'error';
  state(element('status-badge', HTMLElement), tone);
  element('metrics', HTMLElement).setAttribute('aria-busy', 'false');
  refreshRows(element('groups', HTMLElement), available ? data.groups : [], data?.version ?? 0,
    available ? '当前没有活跃共享组。' : data?.message ?? reason);
}
function renderTraffic(data: Traffic | undefined, reason = '', configured?: boolean): void {
  const tone: State = data?.state ?? 'error';
  const current = tone === 'healthy';
  state(element('traffic-state', HTMLElement), tone);
  const counts = data?.counts ?? {};
  const from = data?.windowFrom;
  const through = data?.windowThrough;
  const windowLabel = from && through
    ? 'Nginx 访问日志 · ' + timeLabel(from) + ' – ' + timeLabel(through) + (data?.sampleBounded ? ' · 有限样本' : '')
    : 'Nginx 访问日志 · 采样区间未知';
  write('traffic-window', combine(windowLabel, configured === false ? 'Renderer 未配置' : undefined));
  write('traffic-requests', current ? data?.entries : undefined);
  const denominator = cacheKeys.filter(key => key !== 'BYPASS').reduce((n, key) => n + (counts[key] ?? 0), 0);
  write('hit-rate', current && denominator ? (((counts.HIT ?? 0) / denominator) * 100).toFixed(1) + '%' : undefined);
  write('response-bytes', current && data ? byteLabel(data.responseBytes) : undefined);
  write('origin-requests', current ? data?.upstreamRequests : undefined);
  renderTrend(current ? data?.points : undefined);
  const list = element('cache-counts', HTMLElement);
  if (!current || !data) {
    const empty = tone === 'empty' || tone === 'unconfigured';
    const label = data?.nginxState === 'unavailable' ? 'Nginx 不可用' : tone === 'stale' ? '日志样本已超过 60 秒。' :
      empty ? '等待业务接入 · 有请求后自动刷新' : '无法读取 Nginx 访问日志';
    list.replaceChildren(node('p', reason || label, 'empty'));
    return;
  }
  const rows = cacheKeys.filter(key => counts[key] !== undefined).map(key => description(key, counts[key] ?? 0));
  rows.push(description('HIT 响应量', byteLabel(data.hitResponseBytes)));
  rows.push(description('最新请求', timeLabel(data.observedAt)));
  const details = node('dl');
  details.className = 'data-list';
  details.append(...rows);
  list.replaceChildren(details);
}
function renderTrend(points: Traffic['points']): void {
  const chart = element('upstream-trend', HTMLElement);
  chart.hidden = !points?.some(point => point.entries > 0);
  if (!points) { chart.replaceChildren(); return; }
  const max = Math.max(1, ...points.map(point => point.upstreamRequests));
  chart.replaceChildren(...points.map(point => {
    const column = node('div');
    const label = point.entries ? String(point.upstreamRequests) : dashes;
    const title = timeLabel(point.time) + ' · ' + label;
    const meter = node('meter');
    meter.max = max;
    meter.value = point.upstreamRequests;
    meter.title = title;
    meter.setAttribute('aria-label', title);
    column.append(node('span', label, 'mono'), meter);
    return column;
  }));
}
const diagnosticLabels: Record<string, string> = {
  COLLECTING: '正在采集', FRESH: '已更新', STALE: '数据过期', UNKNOWN: '状态未知',
  UNAVAILABLE: '无法读取', FAIL: '检查失败', PASS: '正常', WARN: '需要关注',
  NOT_APPLICABLE: '不适用', UNVERIFIED: '已存在，尚未深度校验',
};
function diagnosticLabel(value: string): string {
  return diagnosticLabels[value] ?? '状态未知';
}
function renderDiagnostics(data?: Diagnostics): void {
  if (data?.schemaVersion === 2 && (!lastDiagnostics || timeLabel(data.generatedAt) !== dashes)) {
    lastDiagnostics = data;
    lastReceipt = performance.now();
  }
  const current = lastDiagnostics;
  const unavailable = data?.schemaVersion !== 2 || timeLabel(data.generatedAt) === dashes;
  const serverTime = Date.parse(current?.serverTime ?? '') + (performance.now() - lastReceipt);
  const looksStale = (observedAt: string | undefined, limit: number): boolean =>
    observedAt !== undefined && serverTime - Date.parse(observedAt) > limit;
  const pending = current?.freshness === 'COLLECTING' ? 'COLLECTING' : unavailable ? 'UNAVAILABLE' : 'UNKNOWN';
  const verdict = unavailable && current && timeLabel(current.generatedAt) !== dashes ? 'STALE' :
    data?.schemaVersion === 2 ? data.freshness : 'UNAVAILABLE';
  const tone: State = verdict === 'FRESH' ? 'healthy' : verdict === 'FAIL' ? 'error' :
    verdict === 'COLLECTING' ? 'loading' : verdict === 'STALE' ? 'stale' : 'unknown';
  const evidence = current?.health?.sample;
  const freshness = element('diag-freshness', HTMLElement);
  if (evidence && !unavailable) {
    delete freshness.dataset.tone;
    write('diag-freshness', combine(evidenceLabels[evidence.state] ?? '采样正常', timeLabel(evidence.observedAt)));
  } else {
    state(freshness, tone, diagnosticLabel(verdict));
  }
  const labelPoint = (item: DiagnosticPoint | undefined, limit: number, detail?: string): string => {
    if (!item) return diagnosticLabel(pending);
    const label = detail ?? diagnosticLabel(item.state);
    if (item.observedAt && (unavailable || item.sampleFailed || looksStale(item.observedAt, limit))) {
      return '数据过期 · ' + label + ' · ' + timeLabel(item.observedAt);
    }
    return label;
  };
  const check = (id: string, limit = 20000): string => {
    const item = current?.checks?.find(candidate => candidate.id === id);
    const health = current?.health?.checks.find(candidate => candidate.id === id);
    const result = health?.result ?? item?.state;
    const detail = id === 'original-snapshot' && result === 'PASS' ? '完整性校验通过' : undefined;
    if (health && !unavailable) return combine(evidenceLabels[health.evidence.state], detail ?? diagnosticLabel(result ?? 'UNKNOWN'));
    return labelPoint(item, limit, detail);
  };
  const build = data?.installedVersion ?? current?.installedVersion;
  const commit = (data?.installedCommit ?? current?.installedCommit)?.slice(0, 12);
  write('diag-build', combine(build ?? '版本未知', commit));
  write('diag-gate', check('recovery-gate', 125000));
  write('diag-install', check('pending-install'));
  write('diag-config', check('pending-config'));
  write('diag-snapshot', check('original-snapshot', 125000));
  const volume = current?.cacheVolume;
  const cacheLabel = volume ? byteLabel(volume.filesystemAvailableBytes) + ' / ' + byteLabel(volume.filesystemBytes) : diagnosticLabel(pending);
  const oldVolume = current?.cacheAt && (unavailable || current.cacheFailed || looksStale(current.cacheAt, 20000));
  write('diag-volume', oldVolume ? cacheLabel + ' · 数据过期 · ' + timeLabel(current.cacheAt) : cacheLabel);
  const labels: Record<string, string> = {
    nginx: 'Nginx', fanout: 'Fanout', admin: 'Admin', 'config-helper': 'Config Helper',
    'config-socket': 'Config Socket', recovery: 'Recovery Service', diagnostics: '诊断采集',
  };
  const activeLabels: Record<string, string> = {
    active: '运行中', inactive: '未运行', failed: '运行失败', activating: '启动中',
    deactivating: '停止中', reloading: '重载中',
  };
  const services = element('diag-services', HTMLElement);
  const previousRows = new Map(Array.from(services.children, row => [row.id, row]));
  const rows = (current?.services ?? []).map(item => {
    const health = current?.health?.services.find(candidate => candidate.id === item.id);
    let detail = activeLabels[item.active] ?? diagnosticLabel(item.state);
    if (item.runningMatchesDisk === false) detail = '运行版本不一致';
    if (item.executableIdentity === 'UNKNOWN') detail += ' · 运行版本未验证';
    if (health) detail = combine(lifecycleLabels[health.lifecycle], versionLabels[health.version],
      health.versionRetained ? '版本为保留证据' : undefined);
    const content = health ? combine(unavailable ? '数据过期' : evidenceLabels[health.evidence.state], detail,
      item.automaticRestarts === undefined ? undefined : '自动重启 ' + item.automaticRestarts) : labelPoint(item, 20000, detail);
    const id = 'service-' + item.id;
    const previous = previousRows.get(id);
    const value = previous?.querySelector('dd');
    if (previous && value) {
      if (value.textContent !== content) value.textContent = content;
      return previous;
    }
    const row = description(labels[item.id] ?? item.id, content);
    row.id = id;
    row.tabIndex = -1;
    return row;
  });
  if (services.children.length !== rows.length || rows.some((row, index) => services.children[index] !== row)) {
    const active = document.activeElement;
    const restoreFocus = active instanceof HTMLElement && services.contains(active);
    services.replaceChildren(...rows);
    if (restoreFocus) {
      (services.contains(active) ? active : diagnosis.querySelector('summary'))?.focus({preventScroll: true});
    }
  }
}

const serviceLabels: Record<string, string> = {
  nginx: 'Nginx', fanout: 'Fanout', admin: 'Admin', diagnostics: '诊断采集', cache: '缓存卷',
  'config-helper': 'Config Helper', 'config-socket': 'Config Socket', recovery: 'Recovery Service',
  'pending-install': '安装事务', 'pending-config': '配置事务', 'recovery-gate': 'Recovery Gate',
  'original-snapshot': '回滚快照', management: '管理入口',
};
const reasonLabels: Record<string, string> = {
  'sample-aging': '采样延迟', 'sample-expired': '数据过期', 'sample-incomplete': '采样证据不足',
  'version-mismatch': '运行版本不一致', 'service-unavailable': '服务不可用', 'service-transition': '状态切换中',
  'check-failed': '检查异常', 'recovery-blocked': 'Nginx 恢复受阻',
  'disk-critical': '空间不足', 'disk-pressure': '空间压力偏高', 'management-partial': '部分入口不可用',
  'management-unavailable': '入口不可用',
  'upstream-degraded': '业务链路异常', 'connections-growing': '连接异常计数近期增长',
  'api-unavailable': '管理 API 不可用', 'diagnostics-unavailable': '诊断 API 不可用',
};
const lifecycleLabels: Record<string, string> = {
  running: '运行中', standby: '待命', completed: '已完成', listening: '监听中',
  starting: '启动中', stopping: '停止中', stopped: '未运行', failed: '运行失败',
  unavailable: '不可用', recovering: '正在恢复', unknown: '状态未知',
};
const versionLabels: Record<string, string> = {
  verified: '运行版本已验证', mismatch: '运行版本不一致', unverified: '运行版本未验证',
};
const evidenceLabels: Record<string, string> = {
  retained: '保留上次观测', aging: '采样延迟', expired: '数据过期', unknown: '证据不足',
};
const recoveryLabels: Record<string, string> = {
  'waiting-dns': '等待 DNS', validating: '正在校验', starting: '正在启动', restoring: '正在恢复事务',
  recovered: '恢复成功', 'configuration-invalid': '配置无效', 'snapshot-invalid': '快照无效', blocked: '恢复受阻',
};
const bindingReasons: Record<string, string> = {
  'configured-address': '配置地址', 'fixed-lan': '固定地址', 'pinned-lan': '固定接口与子网',
  'fixed-address-migrated': '同网段迁移', 'approved-subnet-unavailable': '核准子网不可用',
  'fixed-address-subnet-unverified': '子网未经授权', 'management-interface-ambiguous': '接口存在歧义',
  'bind-failed': '监听失败', 'port-in-use': '端口被占用', 'listener-stopped': '监听停止',
};
const updateLabels: Record<string, string> = {
  enabled: '自动更新开启', paused: '自动更新暂停', unavailable: '未启用更新组件', unknown: '自动更新策略未知',
};
const restartLabels: Record<string, string> = {
  automatic: '可自动重启服务', interactive: '交互式重启', 'list-only': '仅列出待重启服务',
  suspended: '自动重启暂停', unavailable: '未配置重启钩子', unknown: '服务重启策略未知',
};
const diagnosis = element('advanced-diagnostics', HTMLDetailsElement);
function diagnose(target: string): void {
  diagnosis.open = true;
  (document.getElementById(target) ?? diagnosis.querySelector('summary'))?.focus();
}
button('show-diagnosis').addEventListener('click', () => diagnose(button('show-diagnosis').dataset.target ?? 'diag-freshness'));

function combine(...parts: (string | undefined)[]): string {
  return parts.filter(Boolean).join(' · ');
}

function renderAlerts(alerts: HealthAlert[], tone: State, diagnosticsUnavailable: boolean): void {
  const label = (alert: HealthAlert) => {
    const historical = alert.component !== 'browser' && alert.component !== 'business' &&
      !alert.reasonCode.startsWith('sample-') &&
      (diagnosticsUnavailable || (alert.evidence && alert.evidence.state !== 'current'));
    return combine(serviceLabels[alert.component], reasonLabels[alert.reasonCode] ?? '需要排查',
      historical ? '上次观测' : undefined);
  };
  const list = element('diag-alerts', HTMLElement);
  const signature = JSON.stringify(alerts.map(alert => [alert.id, alert.severity, alert.targetId, label(alert)]));
  if (list.dataset.signature !== signature) {
    const active = document.activeElement;
    const focus = active instanceof HTMLElement && list.contains(active) ? active.dataset.alertId : undefined;
    list.dataset.signature = signature;
    list.replaceChildren(...alerts.map(alert => {
      const row = node('li');
      const control = node('button', label(alert), 'link');
      control.type = 'button';
      control.dataset.alertId = alert.id;
      control.dataset.tone = alert.severity === 'error' ? 'error' : 'degraded';
      control.addEventListener('click', () => diagnose(alert.targetId));
      row.append(control);
      return row;
    }));
    if (focus) {
      (Array.from(list.querySelectorAll('button')).find(item => item.dataset.alertId === focus) ??
        diagnosis.querySelector('summary'))?.focus();
    }
  }
  const alarm = element('health-alarm', HTMLElement);
  alarm.dataset.tone = tone;
  list.hidden = alarm.hidden = alerts.length === 0;
  const first = alerts[0];
  if (first) write('health-alarm-text', label(first) + (alerts.length > 1 ? ' · 共 ' + alerts.length + ' 项' : ''));
  button('show-diagnosis').dataset.target = first?.targetId ?? 'diag-freshness';
}

function renderHealth(data: Diagnostics | undefined, connection: Status | undefined, transportFailed: boolean): void {
  const current = lastDiagnostics;
  const h = current?.health;
  const unavailable = !data || data.schemaVersion !== 2 || timeLabel(data.generatedAt) === dashes;
  const age = data?.health?.sample.ageMs ?? data?.ageMs;
  write('sample-age', !data ? '无法读取采样' : age === undefined ?
    data.health?.phase === 'collecting' || data.freshness === 'COLLECTING' ? '正在采集' : '采样时间未知' :
    Math.max(0, Math.floor(age / 1000)) + ' 秒前更新');
  write('header-build', current?.installedVersion ?? '版本未知');
  write('system-uptime', unavailable ? undefined : durationLabel(current?.uptimeSeconds));
  for (const id of ['nginx', 'fanout', 'admin']) {
    const entry = h?.services.find(service => service.id === id);
    const stale = unavailable ? '数据过期' : entry && evidenceLabels[entry.evidence.state];
    const code = entry?.lifecycle;
    const failed = code === 'failed' || code === 'stopped' || code === 'unavailable' || entry?.version === 'mismatch';
    let label = entry?.version === 'mismatch' ? versionLabels.mismatch : code ? lifecycleLabels[code] : '状态未知';
    if (entry) label = combine(stale, label,
      entry.version === 'mismatch' && entry.versionRetained ? '版本为保留证据' : undefined);
    state(element('health-' + id, HTMLElement), failed ? 'error' : stale ? 'stale' : code === 'running' ? 'healthy' : 'unknown', label);
  }
  const volume = h?.disk;
  const percentage = volume ? volume.pressurePercent.toFixed(1) + '%' : undefined;
  const volumeStatus = volume && (unavailable ? '数据过期' : evidenceLabels[volume.evidence.state]);
  const volumeTime = volumeStatus ? timeLabel(volume?.evidence.observedAt) : undefined;
  const meter = element('volume-meter', HTMLProgressElement);
  if (volume && volume.evidence.state === 'current' && !unavailable) meter.value = volume.pressurePercent;
  else meter.removeAttribute('value');
  write('volume-percent', volumeStatus ? '上次 ' + percentage : percentage);
  write('volume-size', volume ? combine(volumeStatus, volumeTime, byteLabel(volume.pressureBytes) + ' / ' +
    byteLabel(volume.totalBytes), '可用 ' + byteLabel(volume.availableBytes)) : '等待容量样本');
  if (volume) write('diag-volume', combine(
    volumeStatus, volumeStatus ? '上次观测' : undefined, volumeTime,
    '空间压力 ' + percentage,
    volume.usedBytes === undefined ? undefined : '实际已用 ' + byteLabel(volume.usedBytes),
    volume.reservedBytes === undefined ? undefined : '保留空间 ' + byteLabel(volume.reservedBytes),
  ));
  const management = current?.management;
  write('management-state', management ? combine(
    unavailable ? '数据过期' : undefined, management.policy,
    ...management.listeners.map(listener => combine(listener.scope === 'loopback' ? '回环' : listener.scope === 'lan' ? 'LAN' : '显式入口',
      listener.state === 'available' ? '可用' : '不可用', bindingReasons[listener.reason], timeLabel(listener.observedAt))),
    management.requiresAuthorization ? '需要授权' : undefined,
    management.policyPreserved ? '原访问策略保留' : undefined,
  ) : '状态未知');
  const recovery = current?.recovery;
  const nginx = h?.services.find(service => service.id === 'nginx');
  write('recovery-state', recovery ? combine(recovery.current && !unavailable ? undefined : '历史',
    recoveryLabels[recovery.phase] ?? '状态未知', timeLabel(recovery.observedAt)) :
    nginx?.evidence.state === 'current' && !unavailable ? lifecycleLabels[nginx.lifecycle] : '状态未知');
  const maintenance = current?.maintenance;
  const maintenanceAge = Date.parse(data?.serverTime ?? '') - Date.parse(maintenance?.observedAt ?? '');
  const maintenanceCurrent = !unavailable && Number.isFinite(maintenanceAge) &&
    maintenanceAge >= -2000 && maintenanceAge <= 125000;
  write('maintenance-state', maintenance ? combine(
    maintenanceCurrent ? undefined : combine('数据过期', '上次观测', timeLabel(maintenance.observedAt)),
    updateLabels[maintenance.securityUpdates], restartLabels[maintenance.serviceRestarts],
    maintenance.customRestartPolicy ? '有自定义重启规则' : undefined,
    maintenance.automaticReboot === 'true' ? '允许自动重启系统' : undefined,
    maintenance.activity === 'active' ? maintenanceCurrent ? 'APT 正在运行' : '曾观测到 APT 活动' : undefined,
    maintenance.rebootRequired === 'true' ? '系统待重启' : undefined,
  ) : '状态未知');

  const currentHealth = data?.health;
  const alerts = [...(currentHealth?.alerts ?? h?.alerts ?? [])];
  if (unavailable && currentHealth && h !== currentHealth) {
    for (const old of h?.alerts ?? []) {
      if (old.severity === 'error' && !alerts.some(alert => alert.id === old.id)) alerts.push(old);
    }
  }
  if (connection?.quality?.alertCode && data?.rendererConfigured !== false) {
    alerts.push({id: 'business.' + connection.quality.alertCode, severity: 'warning', component: 'business',
      reasonCode: connection.quality.alertCode, targetId: 'diag-quality'});
  }
  if (!data) alerts.unshift({id: 'browser.transport', severity: transportFailed ? 'error' : 'warning', component: 'browser',
    reasonCode: transportFailed ? 'api-unavailable' : 'diagnostics-unavailable', targetId: 'diag-freshness'});
  alerts.sort((a, b) => a.severity === b.severity ? a.id.localeCompare(b.id) : a.severity === 'error' ? -1 : 1);
  const tone: State = alerts.some(item => item.severity === 'error') ? 'error' : alerts.length ? 'degraded' :
    currentHealth?.phase === 'collecting' || data?.freshness === 'COLLECTING' ? 'loading' :
    !unavailable && (currentHealth?.state === 'healthy' || (!h && data?.freshness === 'FRESH')) ? 'healthy' : 'unknown';
  const heading: Record<string, string> = {error: '系统异常', degraded: '注意', healthy: '系统正常',
    loading: '正在采集', unknown: '状态未知'};
  state(element('system-badge', HTMLElement), tone, heading[tone]);
  write('diag-summary', alerts.length ? alerts.length + ' 项告警' : heading[tone]);
  renderAlerts(alerts, tone, unavailable);
}

let activePoll: AbortController | undefined;
async function poll(): Promise<void> {
  if (activePoll || document.visibilityState === 'hidden') return;
  const attempt = new AbortController();
  activePoll = attempt;
  const refresh = button('refresh');
  refresh.disabled = true;
  const signal = (ms: number) => AbortSignal.any([attempt.signal, AbortSignal.timeout(ms)]);
  try {
    const [status, traffic, system] = await Promise.allSettled([
      request<{ status: Status }>('status', undefined, signal(5000)),
      request<{ traffic: Traffic }>('traffic', undefined, signal(5000)),
      request<{ diagnostics: Diagnostics }>('diagnostics', undefined, signal(4000)),
    ]);
    if (attempt.signal.aborted) return;
    const connection = status.status === 'fulfilled' ? status.value.status : undefined;
    const diagnostics = system.status === 'fulfilled' ? system.value.diagnostics : undefined;
    renderStatus(connection, status.status === 'rejected' ? message(status.reason) : '');
    if (traffic.status === 'fulfilled') {
      renderTraffic(traffic.value.traffic, '', diagnostics?.rendererConfigured);
    } else renderTraffic(undefined, message(traffic.reason));
    renderDiagnostics(diagnostics);
    renderHealth(diagnostics, connection, status.status === 'rejected' && traffic.status === 'rejected');
  } finally {
    activePoll = undefined;
    refresh.disabled = false;
    if (attempt.signal.aborted && document.visibilityState === 'visible') void poll();
  }
}
button('refresh').addEventListener('click', () => void poll());
void poll();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void poll();
  else activePoll?.abort();
});
window.setInterval(() => void poll(), 3000);
initializeConfiguration();
