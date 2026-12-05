
import type { Traffic } from './api.js';
import { description, element, node, state, write } from './components.js';
import { byteLabel, dashes, timeLabel } from './format.js';

const cacheKeys = ['HIT', 'MISS', 'BYPASS', 'STALE', 'EXPIRED', 'UPDATING', 'REVALIDATED'] as const;
const utcBucket = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const svgNS = 'http://www.w3.org/2000/svg';

function shape<T extends keyof SVGElementTagNameMap>(tag: T, attributes: Record<string, string | number>, content?: string) {
  const el = document.createElementNS(svgNS, tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, String(value));
  if (content !== undefined) el.textContent = content;
  return el;
}

function chartScale(peak: number): number {
  if (peak <= 3) return 3;
  const step = peak / 3;
  const magnitude = 10 ** Math.floor(Math.log10(step));
  const fraction = step / magnitude;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * magnitude * 3;
}

let trendSignature = '';
function renderTrend(points: Traffic['points']): void {
  const chart = element('upstream-trend', HTMLElement);
  const buckets = points?.length === 6 && points.every(point => Number.isFinite(Date.parse(point.time))
    && Number.isSafeInteger(point.upstreamRequests) && point.upstreamRequests >= 0) && points.some(point => point.entries > 0)
    ? points : undefined;
  const signature = JSON.stringify(buckets ?? []);
  if (signature === trendSignature) return;
  trendSignature = signature;
  chart.hidden = !buckets;
  if (!buckets) { chart.replaceChildren(); return; }

  const peak = Math.max(...buckets.map(point => point.upstreamRequests));
  const max = chartScale(peak);
  const top = 9, bottom = 103, left = 43, right = 358;
  const width = (right - left) / 6;
  const svg = shape('svg', { viewBox: '0 0 362 110', 'aria-hidden': 'true', class: 'chart-plot' });
  for (let grid = 0; grid <= 3; grid++) {
    const y = bottom - (bottom - top) * grid / 3;
    svg.append(shape('line', { x1: left, y1: y, x2: right, y2: y, class: 'chart-grid' }),
      shape('text', { x: left - 5, y: y + 3, 'text-anchor': 'end' }, String(max * grid / 3)));
  }
  const times = node('ul', undefined, 'chart-values');
  for (const [index, point] of buckets.entries()) {
    const value = point.upstreamRequests;
    const x = left + width * index + width / 2;
    if (point.entries > 0) {
      const height = (bottom - top) * value / max;
      if (value > 0) {
        svg.append(shape('rect', { x: x - 13, y: bottom - height, width: 26, height, rx: 2, class: 'chart-bar' }));
      } else {
        svg.append(shape('line', { x1: x - 13, x2: x + 13, y1: bottom, y2: bottom, class: 'chart-zero' }));
      }
    }
    const label = utcBucket.format(new Date(point.time));
    const valueLabel = point.entries > 0 ? String(value) : dashes;
    const item = node('li');
    const time = node('time', label);
    time.dateTime = point.time;
    const count = node('span', valueLabel);
    count.setAttribute('aria-label', point.entries > 0 ? value + ' 次上游请求' : '该时段无日志记录');
    item.append(time, count);
    times.append(item);
  }
  chart.replaceChildren(node('p', '上游请求 · 次 / 5 分钟 · UTC', 'chart-caption'), svg, times);
}

let breakdownSignature = '';
export function renderTraffic(data: Traffic | undefined, reason = '', configured?: boolean): void {
  const tone = data?.state ?? 'error';
  const current = tone === 'healthy';
  const empty = tone === 'empty';
  state(element('traffic-state', HTMLElement), tone);
  const counts = data?.counts ?? {};
  const from = timeLabel(data?.windowFrom);
  const through = timeLabel(data?.windowThrough);
  const limit = data?.sampleBounded ? '截取日志末尾 512 KiB' : '日志窗口样本';
  write('traffic-window', from !== dashes && through !== dashes ? from + '–' + through + ' UTC · ' + limit : '访问日志采样范围未知');
  const show = current || (empty && configured !== false && from !== dashes);
  const denominator = cacheKeys.filter(key => key !== 'BYPASS').reduce((n, key) => n + (counts[key] ?? 0), 0);
  write('traffic-requests', show ? data?.entries : undefined);
  write('hit-rate', current && denominator ? (((counts.HIT ?? 0) / denominator) * 100).toFixed(1) + '%' : undefined);
  write('response-bytes', show && data ? byteLabel(data.responseBytes) : undefined);
  write('origin-requests', show ? data?.upstreamRequests : undefined);
  write('traffic-errors', show ? data?.errors : undefined);
  renderTrend(current ? data?.points : undefined);
  const list = element('cache-counts', HTMLElement);
  if (!current || !data) {
    const label = configured === false ? 'Renderer 尚未配置。' : data?.nginxState === 'unavailable' ? 'Nginx 不可用' :
      tone === 'stale' ? '日志样本已超过 60 秒。' : empty ? '采样窗内暂无请求。' : '无法读取 Nginx 访问日志';
    const text = reason || label;
    if (breakdownSignature !== text) list.replaceChildren(node('p', text, 'empty'));
    breakdownSignature = text;
    return;
  }
  const rows: Array<[string, string | number]> = cacheKeys.filter(key => counts[key] !== undefined).map(key => [key, counts[key] ?? 0]);
  rows.push(['HIT 响应量', byteLabel(data.hitResponseBytes)], ['最新请求', timeLabel(data.observedAt) + ' UTC']);
  const signature = JSON.stringify(rows);
  if (signature === breakdownSignature) return;
  breakdownSignature = signature;
  const details = node('dl', undefined, 'data-list');
  details.append(...rows.map(([label,value]) => description(label,value)));
  list.replaceChildren(details);
}
