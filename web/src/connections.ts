
import type { Group, Status } from './api.js';
import { description, dialog, element, input, node, state, write } from './components.js';
import { dashes, durationLabel, timeLabel } from './format.js';

const list = element('groups', HTMLElement);
const search = input('group-search');
const filter = element('group-filter', HTMLSelectElement);

const groupKey = (group: Group): string => JSON.stringify([group.origin, group.channel, group.tokenId, group.mode]);
const currentRows = new Map<string, HTMLTableRowElement>();
let last: Status | undefined;
let lastReason = '';
let configured: boolean | undefined;
let summarySignature = '';
let emptyReason = '';
let trigger: string | undefined;

function inspect(group: Group, time: string | undefined): void {
  element('group-details', HTMLElement).replaceChildren(
    description('来源', group.origin || dashes),
    description('频道', group.channel || dashes),
    description('模式', group.mode || dashes),
    description('Token 指纹', /^[0-9a-f]{12}$/.test(group.tokenId) ? group.tokenId : dashes),
    description('上游 WebSocket', group.upstreamConnected ? '已连接' : '未连接'),
    description('应用握手', group.upstreamReady ? '已完成' : '未完成'),
    description('内网客户端', group.acknowledgedClients + ' 已握手 / ' + group.localClients + ' 接入'),
    description('连接持续时间', durationLabel(group.upstreamConnected ? group.connectedSeconds : undefined)),
    description('连接代次', group.generation ?? dashes),
    description('队列深度', group.queuedMessages ?? dashes),
    description('重连', group.reconnects ?? dashes),
    description('打开时样本', timeLabel(time) + ' UTC'),
  );
  dialog('inspector').showModal();
}

dialog('inspector').addEventListener('close', () => {
  if (trigger) (currentRows.get(trigger)?.querySelector('button') ?? search).focus({ preventScroll: true });
  trigger = undefined;
});

function newRow(key: string): HTMLTableRowElement {
  const row = node('tr');
  const identity = node('td');
  const open = node('button', undefined, 'link');
  open.type = 'button';
  open.addEventListener('click', () => {
    const current = last?.groups?.find(group => groupKey(group) === key);
    if (current && last?.available) { trigger = key; inspect(current, last.generatedAt); }
  });
  identity.append(open, node('span', undefined, 'secondary'));
  const upstream = node('td');
  upstream.append(node('span', undefined, 'status'), node('span', undefined, 'handshake'));
  row.append(identity, node('td'), upstream, node('td', undefined, 'num'), node('td', undefined, 'num'), node('td', undefined, 'num'));
  return row;
}

function setText(el: Element, value: string | number): void {
  if (el.textContent !== String(value)) el.textContent = String(value);
}
function updateRow(row: HTMLTableRowElement, group: Group, version: number): void {
  const cells = row.cells;
  setText(cells.item(0)!.firstElementChild!, group.origin || '未知来源');
  setText(cells.item(0)!.lastElementChild!, group.channel || dashes);
  setText(cells.item(1)!, group.mode || dashes);
  const badge = cells.item(2)!.firstElementChild as HTMLElement;
  const statusText = group.upstreamConnected ? '已连接' : '未连接';
  if (badge.textContent !== statusText) state(badge, group.upstreamConnected ? 'healthy' : 'degraded', statusText);
  setText(cells.item(2)!.lastElementChild!, group.upstreamReady ? '应用握手完成' : '应用握手未完成');
  setText(cells.item(3)!, group.acknowledgedClients + ' / ' + group.localClients);
  setText(cells.item(4)!, version < 2 ? dashes : (group.queuedMessages ?? dashes));
  setText(cells.item(5)!, version < 2 ? dashes : (group.reconnects ?? dashes));
}

function listReason(data: Status | undefined, reason: string): string {
  if (configured === false) return 'Renderer 尚未配置。';
  if (data?.available) return '当前没有活跃共享组。';
  return data?.message || reason || '尚无 Fanout 样本。';
}

function showRows(): void {
  const all = last?.available && configured !== false ? last.groups : [];
  const query = search.value.trim().toLowerCase();
  const wanted = filter.value;
  const groups = all.filter(group => (!query || [group.origin,group.channel,group.mode].some(value => value.toLowerCase().includes(query))) &&
    (wanted === 'all' || (wanted === 'ready' && group.upstreamConnected && group.upstreamReady) ||
      (wanted === 'pending' && group.upstreamConnected && !group.upstreamReady) ||
      (wanted === 'disconnected' && !group.upstreamConnected)));
  write('connections-description', all.length ? '显示 ' + groups.length + ' / ' + all.length + ' 组' : listReason(last, lastReason));
  const focus = list.contains(document.activeElement) && document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!groups.length) {
    const label = all.length ? '没有匹配的共享组。' : listReason(last, lastReason);
    if (label !== emptyReason || currentRows.size) {
      emptyReason = label;
      currentRows.clear();
      const row = node('tr');
      const cell = node('td', label, 'empty');
      cell.colSpan = 6;
      row.append(cell);
      list.replaceChildren(row);
      if (focus) search.focus({ preventScroll:true });
    }
    return;
  }
  if (emptyReason || !currentRows.size) { list.replaceChildren(); emptyReason = ''; }
  const keys = new Set(groups.map(groupKey));
  for (const [key,row] of currentRows) {
    if (!keys.has(key)) { row.remove(); currentRows.delete(key); }
  }
  groups.forEach((group, index) => {
    const key = groupKey(group);
    const row = currentRows.get(key) ?? newRow(key);
    currentRows.set(key,row);
    updateRow(row,group,last?.version ?? 0);
    if (list.children[index] !== row) list.insertBefore(row,list.children[index] ?? null);
  });
  if (focus && document.activeElement !== focus) (focus.isConnected ? focus : search).focus({preventScroll:true});
}

export function renderConnections(data: Status | undefined, reason: string, rendererConfigured: boolean | undefined): void {
  configured = rendererConfigured;
  last = data;
  lastReason = reason;
  showRows();
  const valid = data?.available === true && configured !== false;
  const tone = configured === false ? 'unconfigured' : data?.state ?? 'error';
  state(element('status-badge', HTMLElement), tone);
  const ordered = valid ? [...data.groups].sort((a,b) => Number(a.upstreamReady) - Number(b.upstreamReady)) : [];
  const label = ordered.length ? ordered.length + ' 个活跃组' : listReason(data,reason);
  write('overview-connection-state', label);
  const groups = ordered.slice(0,3);
  const signature = JSON.stringify([label,groups.map(g=>[g.origin,g.channel,g.acknowledgedClients,g.localClients,g.upstreamReady])]);
  if (summarySignature !== signature) {
    summarySignature = signature;
    element('overview-groups', HTMLElement).replaceChildren(...groups.map(group => {
      const row = node('li');
      const name = node('div', undefined, 'group-name');
      name.append(node('strong', group.channel || group.origin || dashes), node('small', group.channel ? ' · ' + group.origin : ''));
      row.append(name,node('span', group.acknowledgedClients + ' / ' + group.localClients + (group.upstreamReady ? ' 已握手' : ' 待握手'), 'group-count'));
      return row;
    }));
  }
}

search.addEventListener('input', showRows);
filter.addEventListener('change', showRows);
