import { checkLabels, clock, duration, evidenceLabels, lifeLabels, names, number, versionLabels, volume,
  type Alert, type Evidence, type ServiceId, type Snapshot, type Tone } from "./telemetry.js";
import { icons } from "../shared/icons.js";

export function escape(value: string | number) {
  return String(value).replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[char]!);
}
export function icon(name: string) {
  return '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24">' + (icons[name] ?? "") + "</svg>";
}
export function badge(label: string, tone: Tone = "neutral") {
  return '<span class="badge" data-tone="' + tone + '">' + escape(label) + "</span>";
}
export function button(title: string, action: string, kind = "outline", attributes = "") {
  return '<button type="button" class="button ' + kind + '" data-action="' + action + '" ' + attributes + '>' + title + '</button>';
}
type Jump = (page: string, target?: string) => string;
export function jump(label: string, href: string, tail = true) {
  return '<a data-key="' + escape(href) + '" class="jump" href="' + escape(href) + '">' + escape(label) + (tail ? icon("arrow") : "") + '</a>';
}
function panel(title: string, body: string, right = "", description = "", id = "") {
  return '<section class="panel"' + (id ? ' id="' + id + '" data-key="' + id + '" aria-label="' + title + '" tabindex="-1"' : "") + '><header class="panel-head"><div><h2>' + title + '</h2>'
    + (description ? '<p>' + description + '</p>' : "") + '</div>' + right + '</header>' + body + '</section>';
}
export function dataList(rows: readonly (readonly [string,string])[], columns = false) {
  return '<dl class="facts' + (columns ? " columns" : "") + '">' + rows.map(([label,value]) =>
    '<div><dt>' + escape(label) + '</dt><dd>' + escape(value) + '</dd></div>').join("") + '</dl>';
}
function empty(title: string, detail: string) {
  return '<div class="empty"><strong>' + title + '</strong><p>' + detail + '</p></div>';
}
function annotated(e: Evidence) {
  return evidenceLabels[e.state] + (e.ageMs === undefined ? "" : " · " + Math.floor(e.ageMs / 1000) + " 秒前")
    + (e.observedAt ? " · " + clock(e.observedAt) : "");
}
function sampleStatus(s: Snapshot) {
  const d = s.diagnostics.health;
  if (s.transportFailed) return badge("请求失败", "bad");
  if (d.phase === "collecting") return badge("采集中");
  if (d.sample.state === "expired") return badge("样本过期", "warn");
  if (d.phase === "recovering") return badge("恢复中", "warn");
  return d.state === "error" ? badge("本机异常","bad") : d.state === "warning" ? badge("本机需关注","warn")
    : d.state === "healthy" ? badge("本机正常","good") : badge("状态未知");
}
export function statusStrip(s: Snapshot) {
  const d = s.diagnostics.health;
  return sampleStatus(s) + '<span class="sample-time" data-key="sample-time">' + (d.sample.observedAt ? clock(d.sample.observedAt) : "等待样本") + '</span>';
}

const alertText: Record<string, [string,string]> = {
  "service-unavailable": ["服务故障","当前服务观测报告失败。"],
  "version-mismatch": ["运行映像不一致","核对运行映像与已安装文件的观测结果。"],
  "sample-expired": ["采样证据已过期","检查对应采样时间和时效。"],
  "api-unavailable": ["采集请求失败","页面正在重试，已保留最近观测的时间。"],
  "service-transition": ["正在恢复","查看恢复阶段与门禁验收。"],
  "management-partial": ["LAN 管理入口不可用","回环入口为受控回退。"],
  "disk-critical": ["缓存卷空间风险","卷可用空间已达到严重阈值。"],
  "disk-pressure": ["缓存卷空间压力偏高","卷压力达到关注阈值。"],
};
function alertRow(a: Alert, href: Jump) {
  const [title, detail] = alertText[a.reasonCode] ?? ["需要排查", "检查该项最新证据。"];
  const location = names[a.component as ServiceId] ?? "";
  const historic = a.reasonCode === "version-mismatch" && a.evidence.state !== "current";
  return '<article class="alert" data-key="' + a.id + '" data-tone="' + (historic || a.severity === "warning" ? "warn" : "bad") + '"><div><strong>'
    + escape(location ? location + ' · ' + title : title) + '</strong><p>' + escape(historic ? "历史错误保留 · " + annotated(a.evidence) : detail)
    + '</p></div>' + jump("查看证据",href("health",a.targetId)) + '</article>';
}
function businessAlert(s: Snapshot, href: Jump) {
  if (!s.status.quality?.alertCode) return "";
  return '<article class="alert" data-key="business" data-tone="warn"><div><strong>主舞台上游握手未完成</strong><p>海外 WebSocket 已连接，3 台客户端仍等待应用握手。</p></div>'
    + jump("查看连接",href("connections","group-main-stage")) + '</article>';
}
export function alerts(s: Snapshot, href: Jump, overview: boolean) {
  const infra = s.diagnostics.health.alerts;
  const business = overview ? businessAlert(s, href) : "";
  const historical = (a: Alert) => a.reasonCode === "version-mismatch" && a.evidence.state !== "current";
  const historicalCount = infra.filter(historical).length;
  const rows = [...infra].sort((a,b)=>Number(historical(a))-Number(historical(b))).map(alert => alertRow(alert,href)).join("");
  if (!business && !rows) return overview ? "" : panel("当前告警", '<p class="status-text">暂无告警 · 最近采样未报告需处理的系统异常。</p>', "", "", "diag-alerts");
  return overview && !rows ? business : panel(overview ? "需要关注" : "当前告警",
    '<div class="alert-list">' + business + rows + '</div>', infra.length ? badge(historicalCount ? (infra.length - historicalCount) + " 项当前 · " + historicalCount + " 项历史" : infra.length + " 项系统告警") : "", "", "diag-alerts");
}
export function metrics(s: Snapshot) {
  const {status} = s;
  const values = [["内网客户端",status.localClients,"当前接入 Fanout"],["海外连接",status.upstreamConnections,"已建立的上游 WebSocket"],
    ["活跃共享组",status.activeHubs,"按来源、身份和模式分组"],["已确认握手",status.acknowledgedClients,"已完成应用层握手"]] as const;
  return '<section class="metrics" aria-label="连接指标">' + values.map(([label,v,hint]) =>
    '<article class="metric panel"><h2>' + label + '</h2><strong data-metric="' + label + '">' + number(v) + '</strong><p>' + hint + '</p></article>'
  ).join("") + '</section>';
}
export const statusLabels: Record<Snapshot["status"]["state"],string> = {
  healthy:"快照有效",degraded:"快照有效",empty:"无活跃连接",unconfigured:"未配置",stale:"样本过期",unavailable:"数据不可用",
};
export function connections(s: Snapshot, query: string, state: string, full: boolean, route: Jump) {
  const term = query.trim().toLowerCase();
  const all = s.status.groups;
  const groups = all.filter(g => [g.channel,g.origin,g.mode].some(item=>item.toLowerCase().includes(term)) &&
    (state === "all" || g.upstreamReady === (state === "ready")));
  const rows = groups.map(g => '<tr data-key="' + escape(g.channel) + '"><td><button class="table-link" type="button" id="group-' + escape(g.channel)
    + '" data-action="group" data-channel="' + escape(g.channel) + '">' + escape(g.channel) + '</button><small>' + escape(g.origin)
    + '</small></td><td class="hide-small">' + escape(g.mode) + '</td><td>' + (g.upstreamReady ? badge("握手就绪","good") : badge(g.upstreamConnected ? "等待握手" : "未连接","warn"))
    + '</td><td class="num">' + number(g.acknowledgedClients) + ' / ' + number(g.localClients) + '</td><td class="num hide-small">' + number(g.queuedMessages)
    + '</td><td class="num hide-small">' + number(g.reconnects) + '</td></tr>').join("");
  const table = rows ? '<div class="table-wrap" role="region" aria-label="共享连接表格" tabindex="0"><table><thead><tr><th scope="col">频道 / 来源</th>'
    + '<th scope="col" class="hide-small">模式</th><th scope="col">上游状态</th><th scope="col" class="num">已握手 / 客户端</th>'
    + '<th scope="col" class="num hide-small">队列</th><th scope="col" class="num hide-small">重连</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
    : empty(all.length ? "没有匹配的共享组" : statusLabels[s.status.state], all.length ? "清除搜索或切换上游状态。" : s.status.available ? "当前快照有效。" : "当前没有可用的连接快照。");
  const message = all.length ? "显示 " + groups.length + " / " + all.length + " 组" : "Fanout 快照";
  const counts = '<div class="panel-foot"><span>' + message + '</span>'
    + (full ? '<span>' + clock(s.status.generatedAt) + '</span>' : jump("查看共享连接",route("connections","connections-panel"))) + '</div>';
  return panel("共享连接",table+counts,badge(statusLabels[s.status.state],s.status.available ? "neutral" : "warn"),
    "按频道查看上游和下游客户端","connections-panel");
}
export function quality(s: Snapshot) {
  const c = s.status;
  return panel("连接质量", dataList([["上游重连",number(c.reconnects)],["慢端断开",number(c.slowDisconnects)],
    ["队列溢出",number(c.queueOverflows)],["减少的连接",number(c.savedUpstreamConnections)]],true),
    c.quality?.recentGrowth.length ? badge("重连近期增长","warn") : "",
    "故障计数为 Fanout 本次启动累计，减少的连接为当前快照","diag-quality");
}
export function traffic(s: Snapshot, full: boolean, route: Jump) {
  const t = s.traffic;
  const action = full ? "" : jump("查看流量",route("traffic","traffic-panel"));
  if (!t.points) {
    const message = t.state === "empty" ? "当前采样窗内没有请求" : t.state === "stale" ? "流量样本过期" : "流量数据不可用";
    return panel("缓存与流量",empty(message,t.state === "empty" ? "上游请求 0 · 缓存命中率 —" : "等待可用的 Nginx 访问日志样本。"),action,"","traffic-panel");
  }
  const max = Math.ceil(Math.max(...t.points.map(p=>p.upstreamRequests)) / 100) * 100;
  const chart = '<figure class="chart"><figcaption><strong>上游请求</strong><span>每 5 分钟</span></figcaption><div class="bars" role="group" aria-label="上游请求趋势">'
    + t.points.map(p=>'<div class="bar" role="img" aria-label="' + clock(p.time) + ' ' + p.upstreamRequests
      + ' 次"><span>' + p.upstreamRequests + '</span><i style="--value:' + (p.upstreamRequests/max*70) + '%"></i><small>' + p.time.slice(11,16) + '</small></div>').join("") + '</div></figure>';
  const summary = dataList([["样本请求",number(t.entries)],["缓存命中率",t.entries && t.counts ? (t.counts.HIT/t.entries*100).toFixed(1)+"%" : "—"],
    ["响应量",volume(t.responseBytes)],["上游请求",number(t.upstreamRequests)]],true);
  const details = full && t.counts ? dataList([["HIT",number(t.counts.HIT)],["MISS",number(t.counts.MISS)],["BYPASS",number(t.counts.BYPASS)],["错误请求",number(t.errors)],
    ["日志范围",t.sampleBounded ? "截取访问日志尾部" : "完整采样窗"],["观测时间",clock(t.observedAt)]],true) : "";
  return panel("缓存与流量",summary+chart+details,action,
    (t.windowFrom?.slice(11,16) ?? "") + "–" + (t.windowThrough?.slice(11,16) ?? "") + " UTC · Nginx 日志样本","traffic-panel");
}
function serviceBadge(item: Snapshot["diagnostics"]["health"]["services"][number]) {
  if (item.evidence.state !== "current") return badge(evidenceLabels[item.evidence.state], item.evidence.state === "unknown" ? "neutral" : "warn");
  return badge(lifeLabels[item.lifecycle],item.lifecycle === "failed" ? "bad" : item.lifecycle === "running" || item.lifecycle === "listening" ? "good"
    : item.lifecycle === "recovering" || item.lifecycle === "starting" ? "warn" : "neutral");
}
function serviceTiles(s: Snapshot, ids: ServiceId[], full: boolean) {
  const d = s.diagnostics;
  return '<ul class="service-list' + (full ? " service-grid" : "") + '">' + ids.map(id => {
    const item = d.health.services.find(service=>service.id===id)!;
    const counter = d.services.find(service=>service.id===id)?.automaticRestarts;
    const prior = item.evidence.state !== "current" && item.evidence.state !== "unknown";
    return '<li id="service-' + id + '" data-key="' + id + '"' + (full ? ' tabindex="-1"' : '') + '><div class="service-head"><strong>'
      + names[id] + '</strong>' + serviceBadge(item) + '</div>'
      + (full ? '<p>' + (prior ? "上次状态 " + lifeLabels[item.lifecycle] + " · " : "") + (item.evidence.state === "unknown" ? "—" :
        versionLabels[item.version] + (item.versionRetained || prior ? "（上次证据）" : "")) + '</p><small>'
        + (item.evidence.state !== "unknown" && counter !== undefined ? (prior ? "上次观测自动重启 " : "自动重启累计 ") + number(counter) + " · " : "") + annotated(item.evidence) + '</small>'
        : item.version === "mismatch" ? '<small>' + (item.versionRetained ? "上次映像不一致" : "运行映像不一致") + '</small>' : '')
      + '</li>';
  }).join("") + '</ul>';
}
function disk(s: Snapshot, full: boolean) {
  const d = s.diagnostics.health.disk;
  const live = d?.evidence.state === "current";
  if (!d || d.evidence.state === "unknown") return empty("待采集", "当前没有缓存卷容量证据。");
  const value = d.pressurePercent.toFixed(1) + "%";
  const severe = live && (d.pressurePercent >= 90 || d.availableBytes < 64*1024**2);
  const tone = severe ? "bad" : live && d.pressurePercent >= 75 ? "warn" : "neutral";
  const meter = live ? '<progress aria-label="缓存卷空间压力" max="100" value="' + d.pressurePercent + '" data-tone="' + tone + '"></progress>' : '';
  const summary = '<div class="disk-head"><div><span>' + (live ? "缓存卷空间压力" : "上次空间压力") + '</span><strong>' + value
    + '</strong></div><div><span>卷可用</span><strong>' + volume(d.availableBytes) + '</strong></div></div>' + meter
    + '<p class="muted">' + annotated(d.evidence) + (live && severe ? " · 容量风险" : "") + '</p>';
  return summary + (full ? dataList([["卷总量",volume(d.totalBytes)],["压力空间",volume(d.pressureBytes)],["实际已用",volume(d.usedBytes)],
    ["保留空间",volume(d.reservedBytes)]],true) : "");
}
export function systemOverview(s: Snapshot, route: Jump) {
  return panel("系统健康",serviceTiles(s,["nginx","admin","fanout"],false) + '<div class="space-section">' + disk(s,false) + '</div>'
    + '<div class="space-section">' + dataList([["系统运行时间",duration(s.diagnostics.uptimeSeconds)],
      ["Fanout 运行时间",duration(s.status.uptimeSeconds)]],true) + '</div>',
    jump("系统诊断",route("health")), "", "system-overview");
}
const checkValues = { PASS:"通过",WARN:"需要关注",FAIL:"失败",UNKNOWN:"未知",UNVERIFIED:"已存在，未深度校验" };
const policyValues: Record<string,string> = { enabled:"已开启",paused:"已暂停",automatic:"自动",interactive:"交互式", "list-only":"仅列出",
  suspended:"暂停", unavailable:"不可用",true:"是",false:"否",idle:"空闲",active:"活动中",inactive:"未启用",unknown:"未知" };
const stateLabel = (value?: string) => value ? policyValues[value] ?? value : "—";
export function diagnostics(s: Snapshot, route: Jump) {
  const d = s.diagnostics;
  const sampleEvidence = d.health.sample;
  const hiddenValues = sampleEvidence.state === "unknown";
  const checks = '<div class="tile-grid">' + d.health.checks.map(item => {
    const tone = item.evidence.state !== "current" ? "neutral" : item.result === "FAIL" ? "bad" : item.result === "PASS" ? "good" : "warn";
    const prior = item.evidence.state !== "current";
    return '<article class="tile" id="diag-' + item.id + '" data-key="' + item.id + '" tabindex="-1"><h3>' + checkLabels[item.id] + '</h3>'
      + badge(hiddenValues ? "待采集" : (prior ? "上次 · " : "") + checkValues[item.result],tone) + '<small>' + annotated(item.evidence) + '</small></article>';
  }).join("") + '</div>';
  const recovery = d.recovery ? dataList([["Nginx 恢复状态",(d.recovery.current && !s.transportFailed ? "" : "历史 · ") +
    (d.recovery.phase === "waiting-dns" ? "等待 DNS" : "恢复成功")],["观测时间",clock(d.recovery.observedAt)]],true)
    : empty("等待恢复证据","当前没有恢复记录。");
  const management = d.management ? '<div class="tile-grid">' + d.management.listeners.map(listener => {
    const usable = listener.state === "available";
    const fresh = !s.transportFailed && Date.parse(d.serverTime)-Date.parse(listener.observedAt) <= 125000 && sampleEvidence.state === "current";
    return '<article class="tile" data-key="' + listener.scope + '"><h3>' + (listener.scope === "lan" ? "LAN 入口" : "回环入口") + '</h3>'
      + badge((fresh ? "" : "上次 · ") + (usable ? "可用" : "不可用"), fresh ? usable ? "good" : "warn" : "neutral")
      + '<small>' + (listener.reason === "approved-subnet-unavailable" ? "核准子网不可用" : listener.scope === "lan" ? "固定接口与子网" : "配置地址")
      + ' · ' + clock(listener.observedAt) + (listener.currentBoot ? " · 本次启动" : "") + '</small></article>';
  }).join("") + '</div>' + dataList([["访问策略",d.management.policy === "pinned-lan" ? "固定 LAN" : d.management.policy],
    ["安全回退",d.management.requiresAuthorization ? "仅回环 · 恢复 LAN 需授权" : "回环入口已启用"],
    ["策略保留",d.management.policyPreserved ? "原访问策略保留" : "未知"]],true)
    : empty("等待管理入口证据","当前没有监听样本。");
  const m = d.maintenance;
  const maintenance = m ? '<p class="section-note">' + (Date.parse(d.serverTime)-Date.parse(m.observedAt)>125000 || s.transportFailed ? "证据过期 · 上次观测" : "最新观测")
    + ' · ' + clock(m.observedAt) + '</p>' + dataList([["自动安全更新",stateLabel(m.securityUpdates)],["服务重启策略",stateLabel(m.serviceRestarts)],
    ["自动系统重启",stateLabel(m.automaticReboot)],["APT 活动",stateLabel(m.activity)],["系统待重启",stateLabel(m.rebootRequired)],
    ["APT daily / upgrade",stateLabel(m.aptDailyTimer)+" / "+stateLabel(m.aptUpgradeTimer)],["周期自动更新",stateLabel(m.periodicUnattendedUpgrade)],
    ["自定义重启策略",m.customRestartPolicy ? "存在" : "未报告"]],true) : empty("等待维护策略证据","当前没有 APT 采样。");
  const emptyEvidence = hiddenValues ? "采集中" : annotated(sampleEvidence);
  return alerts(s,route,false) + panel("服务运行与映像",'<div class="service-groups"><div class="core-services"><h3>常驻服务</h3>' + serviceTiles(s,["nginx","admin","fanout","diagnostics"],true)
      + '</div><div class="support-services"><h3>配置与恢复单元</h3>' + serviceTiles(s,["config-helper","config-socket","recovery"],true) + '</div></div>',"","系统进程、套接字与恢复单元","diag-services")
    + '<div class="diagnostic-grid">'
    + panel("变更与恢复",checks + '<div id="diag-recovery" class="focus-target" tabindex="-1">' + recovery + '</div>',"","","diag-change")
    + panel("管理入口与安全回退",management,"","","diag-management")
    + panel("缓存卷容量",disk(s,true),"","","diag-cache")
    + panel("系统维护策略",maintenance,"","","diag-maintenance") + '</div>'
    + panel("版本与采样证据",dataList([["安装版本",d.installedVersion ?? "—"],["安装 Commit",d.installedCommit ?? "—"],["架构",d.architecture],
      ["采样生成",clock(d.generatedAt)],["采样时效",emptyEvidence],["服务端时钟",clock(d.serverTime)],["系统运行时间",duration(d.uptimeSeconds)],["Fanout Go 协程",number(s.status.goroutines)]],true),
      sampleStatus(s),"","diag-freshness");
}

