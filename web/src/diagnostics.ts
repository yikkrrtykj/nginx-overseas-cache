import type { DiagnosticPoint, Diagnostics, HealthAlert, State, Status } from './api.js';
import { button, description, element, node, state, write } from './components.js';
import { byteLabel, dashes, durationLabel, timeLabel } from './format.js';
import { openPage } from './navigation.js';

let lastDiagnostics: Diagnostics | undefined;
let lastReceipt = 0;
let installedCommit = '';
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
  const full = data?.installedCommit ?? current?.installedCommit;
  installedCommit = full && /^[0-9a-f]{40}$/.test(full) ? full : '';
  write('diag-build', combine(build ?? '版本未知', installedCommit.slice(0, 12)));
  button('copy-commit').hidden = !installedCommit;
  write('diag-architecture', data?.architecture ?? current?.architecture);
  write('diag-observed', current && timeLabel(current.generatedAt) !== dashes ? timeLabel(current.generatedAt) + ' UTC' : undefined);
  write('diag-gate', check('recovery-gate', 125000));
  write('diag-install', check('pending-install'));
  write('diag-config', check('pending-config'));
  write('diag-snapshot', check('original-snapshot', 125000));
  const volume = current?.cacheVolume;
  const oldVolume = current?.cacheAt && (unavailable || current.cacheFailed || looksStale(current.cacheAt, 20000));
  if (!current?.health?.disk) updateFacts('diag-volume', volume ? [
    ['卷总量', byteLabel(volume.filesystemBytes)], ['可用空间', byteLabel(volume.filesystemAvailableBytes)],
    ['采样证据', combine(oldVolume ? '数据过期 · 上次观测' : '当前', timeLabel(current?.cacheAt))],
  ] : [['采样证据', diagnosticLabel(pending)]]);
  renderServices(current, unavailable, looksStale);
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
  'loopback-ready': '回环监听就绪', 'listener-ready': '监听就绪',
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
function diagnose(target: string): void {
  const allowed = target.startsWith('diag-') || target.startsWith('service-') || target === 'volume-health';
  openPage(allowed ? target : 'diagnostics');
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
        document.getElementById('diagnostics-title'))?.focus();
    }
  }
  const alarm = element('health-alarm', HTMLElement);
  alarm.dataset.tone = tone;
  element('diagnostic-alerts', HTMLElement).hidden = alerts.length === 0;
  const hasBusiness = alerts.some(alert => alert.component === 'business');
  element('business-alarm', HTMLElement).hidden = !hasBusiness;
  if (hasBusiness) write('business-alarm-text', label(alerts.find(alert => alert.component === 'business')!));
  const system = alerts.filter(alert => alert.component !== 'business');
  alarm.hidden = system.length === 0;
  const first = system[0];
  if (first) write('health-alarm-text', label(first) + (system.length > 1 ? ' · 共 ' + system.length + ' 项' : ''));
  button('show-diagnosis').dataset.target = first?.targetId ?? 'diag-freshness';
}

export function renderHealth(data: Diagnostics | undefined, connection: Status | undefined, transportFailed: boolean): void {
  renderDiagnostics(data);
  const current = lastDiagnostics;
  const h = current?.health;
  const unavailable = !data || data.schemaVersion !== 2 || timeLabel(data.generatedAt) === dashes;
  const age = data?.health?.sample.ageMs ?? data?.ageMs;
  write('sample-age', !data ? '无法读取采样' : age === undefined ?
    data.health?.phase === 'collecting' || data.freshness === 'COLLECTING' ? '' : '采样时间未知' :
    Math.max(0, Math.floor(age / 1000)) + ' 秒前更新');
  write('system-uptime', unavailable ? undefined : durationLabel(current?.uptimeSeconds));
  for (const id of ['nginx', 'fanout', 'admin']) {
    const entry = h?.services.find(service => service.id === id);
    const stale = entry ? (unavailable ? '数据过期' : evidenceLabels[entry.evidence.state]) : undefined;
    const code = entry?.lifecycle;
    const failed = code === 'failed' || code === 'stopped' || code === 'unavailable' || entry?.version === 'mismatch';
    let label = entry?.version === 'mismatch' ? versionLabels.mismatch : code ? lifecycleLabels[code] : '状态未知';
    if (entry) label = combine(stale, label,
      entry.version === 'mismatch' && entry.versionRetained ? '版本为保留证据' : undefined);
    state(element('health-' + id, HTMLElement), stale ? 'stale' : failed ? 'error' : code === 'running' ? 'healthy' : 'unknown', label);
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
  if (volume) updateFacts('diag-volume', [
    ['空间压力', combine(volumeStatus ? '上次观测' : undefined, percentage)],
    ['压力空间', byteLabel(volume.pressureBytes)], ['卷总量', byteLabel(volume.totalBytes)],
    ['可用空间', byteLabel(volume.availableBytes)],
    ['实际已用', volume.usedBytes === undefined ? dashes : byteLabel(volume.usedBytes)],
    ['保留空间', volume.reservedBytes === undefined ? dashes : byteLabel(volume.reservedBytes)],
    ['采样证据', combine(volumeStatus ?? '当前', timeLabel(volume.evidence.observedAt))],
  ]);
  const management = current?.management;
  const scopes = { loopback: '回环', lan: 'LAN' };
  const policy = {
    loopback: '仅回环',
    pinned: '固定 LAN 子网',
    'pinned-lan': '固定 LAN 子网',
    'fixed-lan': '固定 LAN 地址',
    explicit: '明确配置',
  };
  updateFacts('management-state', management ? [
    ['访问策略', policy[management.policy as keyof typeof policy] ?? management.policy],
    ...management.listeners.map(listener => [
      scopes[listener.scope as keyof typeof scopes] ?? '显式入口',
      combine(unavailable || listener.currentBoot === false ? '上次观测' : undefined,
        listener.state === 'available' ? '可用' : '不可用', bindingReasons[listener.reason], timeLabel(listener.observedAt)),
    ] as [string,string]),
    ['授权', management.requiresAuthorization ? '需要授权' : '—'],
    ['回退', management.policyPreserved ? '原访问策略保留' : '—'],
  ] : [['管理入口', '状态未知']]);
  const recovery = current?.recovery;
  const nginx = h?.services.find(service => service.id === 'nginx');
  write('recovery-state', recovery ? combine(recovery.current && !unavailable ? undefined : '历史',
    recoveryLabels[recovery.phase] ?? '状态未知', timeLabel(recovery.observedAt)) :
    nginx?.evidence.state === 'current' && !unavailable ? lifecycleLabels[nginx.lifecycle] : '状态未知');
  const maintenance = current?.maintenance;
  const maintenanceAge = Date.parse(data?.serverTime ?? '') - Date.parse(maintenance?.observedAt ?? '');
  const maintenanceCurrent = !unavailable && Number.isFinite(maintenanceAge) &&
    maintenanceAge >= -2000 && maintenanceAge <= 125000;
  const toggle = (value: string): string => value === 'true' ? '是' : value === 'false' ? '否' : '未知';
  const timer = (value: string): string => ({ active: '活动中', inactive: '未运行', masked: '已屏蔽', failed: '失败',
    enabled: '已启用', disabled: '未启用', missing: '未安装' }[value] ?? '未知');
  updateFacts('maintenance-state', maintenance ? [
    ['采样证据', combine(maintenanceCurrent ? '当前' : '数据过期 · 上次观测', timeLabel(maintenance.observedAt))],
    ['自动安全更新', updateLabels[maintenance.securityUpdates] ?? '未知'],
    ['服务重启策略', combine(restartLabels[maintenance.serviceRestarts], maintenance.customRestartPolicy ? '有自定义重启规则' : undefined) || '未知'],
    ['自动系统重启', toggle(maintenance.automaticReboot)],
    ['APT 活动', maintenance.activity === 'active' ? (maintenanceCurrent ? 'APT 正在运行' : '曾观测到 APT 活动') : maintenance.activity === 'idle' ? '空闲' : '未知'],
    ['系统待重启', toggle(maintenance.rebootRequired)],
    ['APT 日常 / 升级', timer(maintenance.aptDailyTimer) + ' / ' + timer(maintenance.aptUpgradeTimer)],
    ['周期性自动更新', timer(maintenance.periodicUnattendedUpgrade)],
  ] : [['系统维护策略', '状态未知']]);

  const currentHealth = data?.health;
  const alerts = [...(currentHealth?.alerts ?? h?.alerts ?? [])];
  if (unavailable && currentHealth && h !== currentHealth) {
    for (const old of h?.alerts ?? []) {
      if (old.severity === 'error' && !alerts.some(alert => alert.id === old.id)) alerts.push(old);
    }
  }
  if (connection?.quality?.alertCode && current?.rendererConfigured !== false) {
    alerts.push({id: 'business.' + connection.quality.alertCode, severity: 'warning', component: 'business',
      reasonCode: connection.quality.alertCode, targetId: 'diag-quality'});
  }
  if (current?.rendererConfigured !== false && connection?.available && connection.state === 'degraded' &&
      !alerts.some(alert => alert.reasonCode === 'upstream-degraded')) {
    alerts.push({ id: 'business.upstream', severity: 'warning', component: 'business', reasonCode: 'upstream-degraded', targetId: 'diag-quality' });
  }
  element('renderer-entry', HTMLElement).hidden = current?.rendererConfigured !== false;
  if (!data) alerts.unshift({id: 'browser.transport', severity: transportFailed ? 'error' : 'warning', component: 'browser',
    reasonCode: transportFailed ? 'api-unavailable' : 'diagnostics-unavailable', targetId: 'diag-freshness'});
  alerts.sort((a, b) => a.severity === b.severity ? a.id.localeCompare(b.id) : a.severity === 'error' ? -1 : 1);
  const systemAlerts = alerts.filter(item => item.component !== 'business');
  const tone: State = systemAlerts.some(item => item.severity === 'error') ? 'error' : systemAlerts.length ? 'degraded' :
    currentHealth?.phase === 'collecting' || data?.freshness === 'COLLECTING' ? 'loading' :
    !unavailable && (currentHealth?.state === 'healthy' || (!h && data?.freshness === 'FRESH')) ? 'healthy' : 'unknown';
  const heading: Record<string, string> = {error: '系统异常', degraded: '注意', healthy: '系统正常',
    loading: '正在采集', unknown: '状态未知'};
  state(element('system-badge', HTMLElement), tone, heading[tone]);
  write('diag-summary', alerts.length ? alerts.length + ' 项告警' : heading[tone]);
  renderAlerts(alerts, tone, unavailable);
}


function updateFacts(id: string, facts: readonly (readonly [string,string])[]): void {
  const list = element(id, HTMLElement);
  const key = JSON.stringify(facts);
  if (list.dataset.signature === key) return;
  list.dataset.signature = key;
  list.replaceChildren(...facts.map(([label,value]) => description(label,value)));
}

const coreServices = ['nginx', 'fanout', 'admin', 'diagnostics'];
function renderServices(current: Diagnostics | undefined, unavailable: boolean,
  looksStale: (time: string | undefined, limit: number) => boolean): void {
  const source = current?.services ?? [];
  const statuses = current?.health?.services ?? [];
  const ids = [...new Set([...coreServices, 'config-helper', 'config-socket', 'recovery', ...source.map(row => row.id)])];
  for (const [listId, keys] of [
    ['diag-core-services', ids.filter(id => coreServices.includes(id))],
    ['diag-aux-services', ids.filter(id => !coreServices.includes(id))],
  ] as const) {
    const list = element(listId, HTMLElement);
    const active = list.contains(document.activeElement) && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const rows = keys.map(id => {
      const raw = source.find(item => item.id === id);
      const health = statuses.find(item => item.id === id);
      const activeLabel = raw ? ({ active: '运行中', failed: '运行失败', inactive: '未运行',
        activating: '启动中', deactivating: '停止中', reloading: '重载中' }[raw.active] ?? diagnosticLabel(raw.state)) : '未观测';
      const lifecycle = health ? (lifecycleLabels[health.lifecycle] ?? '状态未知') : activeLabel;
      const image = health ? versionLabels[health.version] :
        raw?.runningMatchesDisk === false ? '运行版本不一致' : raw?.executableIdentity === 'UNKNOWN' ? '运行版本未验证' :
        raw?.executableIdentity === 'PASS' ? '运行版本已验证' : undefined;
      const observed = health?.evidence.observedAt ?? raw?.observedAt;
      const old = unavailable || (health ? health.evidence.state !== 'current' : raw?.sampleFailed || looksStale(observed, 20000));
      const ageLabel = unavailable ? '数据过期' : health ? evidenceLabels[health.evidence.state] : old ? '数据过期' : undefined;
      const detail = combine(lifecycle, image, health?.versionRetained ? '版本为保留证据' : undefined);
      const evidence = combine(ageLabel, observed ? timeLabel(observed) + ' UTC' : undefined,
        raw?.automaticRestarts === undefined ? undefined : '自动重启累计 ' + raw.automaticRestarts);
      let row = list.querySelector<HTMLLIElement>('li[id="service-' + id.replace(/[^a-z0-9-]/g, '') + '"]');
      if (!row) {
        row = node('li');
        row.id = 'service-' + id.replace(/[^a-z0-9-]/g, '');
        row.tabIndex = -1;
        const statusPane = node('div');
        statusPane.append(node('div'), node('small', undefined, 'service-evidence'));
        row.append(node('strong', serviceLabels[id] ?? id), statusPane);
      }
      const content = row.lastElementChild!;
      const status = content.firstElementChild as HTMLElement;
      const tone: State = old && (raw || health) ? 'stale' :
        (health?.lifecycle === 'failed' || health?.version === 'mismatch' || raw?.active === 'failed') ? 'error' : 'unknown';
      if (status.textContent !== detail || status.dataset.tone !== tone) state(status,tone,detail);
      if (content.lastElementChild!.textContent !== evidence) content.lastElementChild!.textContent = evidence;
      return row;
    });
    if (rows.length !== list.children.length || rows.some((row,index) => list.children[index] !== row)) {
      list.replaceChildren(...rows);
      if (active) (active.isConnected ? active : list.closest<HTMLElement>('#diag-services'))?.focus({preventScroll:true});
    }
  }
}

button('copy-commit').addEventListener('click', async () => {
  if (!installedCommit) return;
  try {
    await navigator.clipboard.writeText(installedCommit);
    write('copy-feedback', '已复制完整 SHA');
  } catch { write('copy-feedback', installedCommit); }
});
