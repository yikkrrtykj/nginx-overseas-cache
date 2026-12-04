import "../shared/theme.css";
import {
  bars, cacheCounts, candidate, configFields, connectionStatus, demoPage, differences, filterGroups,
  fixture, format, groupMetrics, initialConfig, navigation, periods, pressure, qualityMetrics, route, scenarios, services,
  validDomain, type Config, type Group, type Scenario, type Status,
} from "../shared/demo.js";
import { icons } from "../shared/icons.js";

const root = document.querySelector<HTMLDivElement>("#app")!;
let scenario: Scenario = "warning";
let sample = 0;
let query = "";
let health = "all";
let applied = { ...initialConfig };
let draft = { ...applied };
let backup: Config | null = null;
let source = "";
let discovered = false;
let configurationFeedback = "";
let discoveryFeedback = "";
let invalid = false;

function escape(value: string | number) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}
function icon(name: string) {
  return '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24">' + (icons[name] ?? "") + "</svg>";
}
function badge(status: Status) {
  return '<span class="badge" data-tone="' + status.tone + '">' + escape(status.label) + "</span>";
}
function link(title: string, target: string, style = "ghost") {
  return '<a class="button button-' + style + '" href="#' + target + '">' + title + icon("arrow") + "</a>";
}
function control(title: string, action: string, style = "outline") {
  return '<button class="button button-' + style + '" type="button" data-action="' + action + '">' + title + "</button>";
}
function heading(title: string, body = "", action = "") {
  return '<header class="card-head"><div><h2>' + title + "</h2>" + (body ? "<p>" + body + "</p>" : "")
    + '</div><div class="section-actions">' + action + "</div></header>";
}
function incident() {
  const alert = fixture(scenario).incident;
  if (!alert) return "";
  const target = alert.target + (alert.anchor ? "/" + alert.anchor : "");
  return '<div class="notice" role="status" data-tone="' + alert.tone + '"><div class="notice-main">' + icon("alert")
    + '<div><div class="notice-title"><span>' + alert.title + "</span>"
    + badge({ label: alert.category, tone: alert.tone }) + "</div><p>" + alert.body
    + "</p></div></div>" + link(alert.target === "connections" ? "查看连接" : "查看详情", target, "outline") + "</div>";
}
function metrics() {
  return '<section aria-label="连接指标" class="metrics">' + groupMetrics(fixture(scenario)).map(metric =>
    '<article class="card metric"><div class="metric-header"><span>' + metric.label + '</span><span class="metric-icon">'
    + icon(metric.icon) + "</span></div><strong>" + metric.value + "</strong><p>" + metric.note + "</p></article>").join("") + "</section>";
}
function rows() {
  const data = fixture(scenario);
  const groups = filterGroups(data.groups, query, health);
  if (!groups.length) {
    const message = data.groups.length ? "没有匹配的共享组" : data.connections.label;
    return '<tr><td class="empty" colspan="6">' + message + "</td></tr>";
  }
  return groups.map(group => '<tr><td><button type="button" class="table-link" id="group-' + group.id + '" data-action="group" data-id="'
    + group.id + '">' + group.channel + "</button><small>" + group.origin + '</small></td><td class="optional">'
    + group.mode + "</td><td>" + badge(connectionStatus(group)) + '</td><td class="num">' + group.ack + " / "
    + group.clients + '</td><td class="num optional">' + group.queue + '</td><td class="num optional">'
    + group.reconnects + "</td></tr>").join("");
}
function groupCount() {
  const groups = fixture(scenario).groups;
  return groups.length ? "显示 " + filterGroups(groups, query, health).length + " / " + groups.length + " 组" : "Fanout 快照";
}
function connections(full: boolean) {
  const filters = '<div class="filters"><label class="search">' + icon("search")
    + '<span class="sr-only">搜索共享组</span><input id="search" class="field" type="search" placeholder="搜索频道、来源或模式" value="' + escape(query) + '"></label>'
    + '<label><span class="sr-only">筛选上游状态</span><select id="health-filter" class="select">'
    + [["all","所有上游状态"],["ready","握手就绪"],["reconnecting","正在重连"]].map(([value,label]) =>
      '<option value="' + value + '"' + (health === value ? " selected" : "") + ">" + label + "</option>").join("")
    + "</select></label></div>";
  return '<section class="card ' + (full ? "" : "page-compact") + '">'
    + heading("共享连接", "按来源、频道与模式查看 WebSocket 共享组", badge(fixture(scenario).connections))
    + (full ? filters : "") + '<div class="table-wrap" role="region" aria-label="共享连接表格" tabindex="0"><table>'
    + '<thead><tr><th scope="col">频道 / 来源</th><th scope="col" class="optional">模式</th><th scope="col">上游状态</th>'
    + '<th scope="col" class="num">已握手 / 客户端</th><th scope="col" class="num optional">队列</th>'
    + '<th scope="col" class="num optional">重连</th></tr></thead><tbody id="groups">' + rows() + "</tbody></table></div>"
    + '<div class="table-foot"><span id="group-count" aria-live="polite">' + groupCount() + "</span>"
    + (full ? "<span>连接数来源于 Fanout</span>" : link("查看共享连接", "connections")) + "</div></section>";
}
function chart() {
  return '<div class="chart" role="group" aria-label="上游请求趋势"><div class="chart-label"><strong>上游请求趋势</strong><span>5 分钟 / 格</span></div>'
    + '<div class="bars">' + bars.map((count, index) => '<div class="bar" role="img" aria-label="' + periods[index] + "，" + count
      + ' 次请求"><span aria-hidden="true">' + count + '</span><div class="bar-fill" style="--height:' + (count / 260 * 100) + '%"></div></div>').join("")
    + '</div><div class="periods" aria-hidden="true">' + periods.map(time => "<span>" + time + "</span>").join("") + "</div></div>";
}
function pairs(values: ReadonlyArray<readonly [string, string | number]>) {
  return '<dl class="kv">' + values.map(([label, value]) =>
    "<div><dt>" + escape(label) + "</dt><dd>" + escape(value) + "</dd></div>").join("") + "</dl>";
}
function traffic(full: boolean) {
  const data = fixture(scenario);
  const summary = [["样本请求","5,240"],["缓存命中率","87.0%"],["响应量","1.8 GiB"],["上游请求","1,015"]];
  return '<section class="card">' + heading("缓存与流量", "Nginx 访问日志样本", data.traffic ? '<span class="window">12:10–12:40 UTC</span>' : "")
    + (data.traffic ? '<div class="mini-metrics">' + summary.map(([label,value]) =>
      '<div class="mini-metric"><span>' + label + "</span><strong>" + value + "</strong></div>").join("") + "</div>"
      + chart() + (full ? pairs(cacheCounts.map(([label,count]) => [label, format(count)])) : "")
      : '<p class="empty">暂无可用流量样本</p>') + "</section>";
}
function quality() {
  return '<section class="card quality">' + heading("连接质量", "本次 Fanout 启动以来累计")
    + '<div class="mini-metrics">' + qualityMetrics(fixture(scenario)).map(([label,value]) =>
      '<div class="mini-metric"><span>' + label + '</span><strong>' + value + '</strong></div>').join("") + '</div></section>';
}
function diagnostics(full: boolean) {
  const data = fixture(scenario);
  return '<section class="card health-card focus-target" id="service-health" tabindex="-1">'
    + heading("本机服务", "进程和缓存卷状态", full ? badge(data.health) : link("打开诊断", "health"))
    + '<div class="service-list">' + services(scenario).map(service => '<div class="service"><div class="service-name">'
      + icon("server") + "<strong>" + service.name + "</strong><small>" + service.detail + "</small></div>"
      + badge(service.status) + "</div>").join("") + "</div>"
    + '<div class="disk"><div class="disk-title"><span>缓存卷空间压力</span><strong>' + (data.disk ? pressure + "%" : "—") + "</strong></div>"
    + (data.disk ? '<progress max="100" value="' + pressure + '" aria-label="缓存卷空间压力"></progress>' : "") + "</div></section>"
    + (full ? '<section class="card focus-target" id="evidence" tabindex="-1">' + heading("采样与恢复证据")
      + pairs([["采样状态",data.freshness],["最后样本",data.time === "—" ? "—" : data.time + " UTC"],["恢复阶段",data.phase],
        ["Recovery Gate",scenario === "recovering" ? "待验证" : data.freshness === "样本有效" ? "已通过" : "未知"],
        ["安装版本","v2.0.0-rc.4 · 演示"],["可用缓存卷空间",data.disk ? "38 GiB" : "—"]]) + "</section>" : "");
}
function configuration() {
  const fields = configFields.map(([name,label]) => '<label class="field-label">' + label
    + '<input class="field" name="' + name + '" required maxlength="' + (name === "origin" || name === "cdn" ? "253" : "128")
    + '" spellcheck="false" autocomplete="off" value="' + escape(draft[name]) + '"></label>');
  return '<div class="forms"><section class="card">' + heading("Renderer 参数", "变更仅作用于本页的演示数据。")
    + '<form id="configuration-form">' + fields.slice(0, 2).join("") + '<div class="field-grid">' + fields.slice(2).join("")
    + '</div><div class="field-label">Token<small>演示值已遮蔽</small></div>'
    + '<div class="form-actions"><button type="submit" class="button button-primary">核对变更</button>'
    + '<button type="button" class="button button-outline" data-action="rollback"' + (backup ? "" : " disabled") + ">模拟回滚</button></div>"
    + '<p class="feedback" role="status" data-tone="' + (invalid ? "bad" : "ok") + '">' + escape(configurationFeedback) + "</p></form></section>"
    + '<section class="card">' + heading("网页识别", "示例地址 https://demo.example/preview。")
    + '<form id="discover-form"><label class="field-label">原始网页地址<input class="field" name="source" type="url" value="' + escape(source)
    + '" required placeholder="https://demo.example/preview"></label><div class="form-actions"><button type="submit" class="button button-outline">模拟识别</button></div>'
    + '<p class="feedback" role="status" data-tone="' + (discovered ? "ok" : "bad") + '">' + escape(discoveryFeedback) + "</p>"
    + (discovered ? '<div class="candidate"><strong>' + candidate.origin + '</strong><span>频道 ' + candidate.channel + "</span>"
      + control("填入候选配置", "candidate") + "</div>" : "") + "</form></section></div>";
}
function focusDestination() {
  const anchor = location.hash.split("/")[1];
  const destination = (anchor && document.getElementById(anchor)) || document.getElementById("page-title");
  destination?.focus();
  if (anchor) destination?.scrollIntoView({ block: "nearest" });
}
function render() {
  const page = route();
  const current = navigation.find(item => item.id === page)!;
  const data = fixture(scenario);
  const menu = navigation.map(item => '<a class="side-link" href="#' + item.id + '"'
    + (page === item.id ? ' aria-current="page"' : "") + ">" + icon(item.icon) + "<span>" + item.title + "</span></a>").join("");
  const options = scenarios.map(([value,label]) => '<option value="' + value + '"' + (scenario === value ? " selected" : "") + ">" + label + "</option>").join("");
  const content = page === "overview" ? incident() + metrics() + '<div class="work-grid"><div class="stack">' + connections(false) + quality()
    + '</div><div class="stack">' + traffic(false) + diagnostics(false) + "</div></div>"
    : page === "connections" ? connections(true) : page === "traffic" ? '<div class="detail-grid">' + traffic(true) + "</div>"
    : page === "health" ? '<div class="detail-grid">' + diagnostics(true) + "</div>" : configuration();
  root.innerHTML = '<a class="skip" href="#page-title" data-action="skip">跳到主内容</a><div class="frame"><aside class="sidebar">'
    + '<a class="brand" href="#overview"><span class="brand-mark">' + icon("logo") + '</span><span><span class="brand-title">Overseas Cache</span>'
    + '<span class="brand-note">Renderer 运维控制台</span></span></a><p class="nav-label">运维工作台</p>'
    + '<nav class="side-nav" aria-label="主导航">' + menu + '</nav><div class="sidebar-foot">' + icon("layers")
    + '<div><strong>设计原型 · 演示数据</strong><small>Native TypeScript</small></div></div></aside>'
    + '<div class="workspace"><header class="topbar"><div class="crumb"><span>运维工作台</span>' + icon("chevron") + "<strong>" + current.title + "</strong></div>"
    + '<div class="toolbar"><label for="scenario">演示场景</label><select id="scenario" class="select" aria-label="演示场景">' + options
    + "</select>" + control(icon("refresh") + "刷新", "refresh") + '</div></header><main class="content"><div class="page-head"><div>'
    + '<h1 id="page-title" tabindex="-1">' + current.title + "</h1><p>" + current.copy + '</p></div><div class="top-state" role="status">'
    + badge(data.health) + '<span class="meta">' + data.freshness + (data.time === "—" ? "" : " · " + data.time + " UTC")
    + '</span></div></div>' + content + '<footer class="bottom"><span>演示数据 · v2.0.0-rc.4</span><span id="sample-status" aria-live="polite">'
    + (sample ? "已刷新演示样本 · " + sample : "") + "</span></footer></main></div></div>";
}
function show(title: string, description: string, body: string, opener: HTMLElement, type: "sheet" | "modal", confirm?: () => void) {
  const dialog = document.createElement("dialog");
  dialog.className = type;
  dialog.setAttribute("aria-labelledby", "dialog-title");
  dialog.setAttribute("aria-describedby", "dialog-description");
  dialog.innerHTML = '<div class="modal-head"><div><h2 id="dialog-title">' + escape(title) + '</h2><p id="dialog-description">'
    + escape(description) + '</p></div><button class="button button-outline" type="button" aria-label="关闭对话框" data-dismiss>'
    + icon("close") + "</button></div>" + body + '<div class="form-actions"><button class="button button-outline" type="button" data-dismiss autofocus>'
    + (confirm ? "取消" : "关闭") + "</button>"
    + (confirm ? '<button class="button button-primary" type="button" data-confirm>确认模拟</button>' : "") + "</div>";
  dialog.querySelectorAll("[data-dismiss]").forEach(button => button.addEventListener("click", () => dialog.close()));
  dialog.querySelector("[data-confirm]")?.addEventListener("click", () => { dialog.close("confirm"); });
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (dialog.returnValue === "confirm" && confirm) {
      confirm();
      document.querySelector<HTMLElement>("#configuration-form button[type=submit]")?.focus();
    } else { opener.focus(); }
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector<HTMLElement>("[autofocus]")?.focus();
}
function inspect(group: Group, opener: HTMLElement) {
  show("连接详情", group.channel + " · " + group.origin,
    pairs([["上游状态",connectionStatus(group).label],["渲染模式",group.mode],["已握手 / 客户端",group.ack + " / " + group.clients],
      ["队列消息",group.queue],["重连累计",group.reconnects],["上游代数",group.generation],["当前连接时长",group.connectedFor]]),
    opener,"sheet");
}
function confirmConfig(next: Config, opener: HTMLElement, rollback: boolean) {
  const changes = differences(applied, next);
  if (!changes.length) {
    configurationFeedback = "当前没有待应用的变更。";
    invalid = false;
    render();
    document.querySelector<HTMLElement>("#configuration-form button[type=submit]")?.focus();
    return;
  }
  show(rollback ? "核对模拟回滚" : "核对配置变更", "确认后更新本页演示数据。", pairs(changes.map(([key,label]) =>
    [label, applied[key] + " → " + next[key]])), opener, "modal", () => {
    const previous = applied;
    applied = { ...next };
    draft = { ...next };
    backup = previous;
    invalid = false;
    configurationFeedback = rollback ? "已恢复演示配置。" : "已应用演示配置。";
    render();
  });
}
function updateRows() {
  document.querySelector("#groups")!.innerHTML = rows();
  document.querySelector("#group-count")!.textContent = groupCount();
}
root.addEventListener("input", event => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  if (input.id === "search") { query = input.value; updateRows(); }
  if (configFields.some(([field]) => field === input.name)) draft[input.name as keyof Config] = input.value;
  if (input.name === "source") source = input.value;
});
root.addEventListener("change", event => {
  const choice = event.target;
  if (!(choice instanceof HTMLSelectElement)) return;
  if (choice.id === "scenario") {
    scenario = choice.value as Scenario;
    query = "";
    health = "all";
    render();
    document.querySelector<HTMLElement>("#scenario")?.focus();
  }
  if (choice.id === "health-filter") { health = choice.value; updateRows(); }
});
root.addEventListener("click", event => {
  if (!(event.target instanceof Element)) return;
  const control = event.target.closest<HTMLElement>("[data-action]");
  if (!control) return;
  switch (control.dataset.action) {
    case "skip": event.preventDefault(); document.getElementById("page-title")?.focus(); break;
    case "refresh":
      document.querySelector("#sample-status")!.textContent = "已刷新演示样本 · " + ++sample;
      break;
    case "group": {
      const group = fixture(scenario).groups.find(item => item.id === control.dataset.id);
      if (group) inspect(group, control);
      break;
    }
    case "candidate":
      draft = { ...candidate };
      invalid = false;
      configurationFeedback = "候选已填入，等待核对。";
      render();
      document.querySelector<HTMLElement>("[name=origin]")?.focus();
      break;
    case "rollback":
      if (backup) confirmConfig(backup, control, true);
      break;
  }
});
root.addEventListener("submit", event => {
  if (!(event.target instanceof HTMLFormElement)) return;
  event.preventDefault();
  const opener = (event as SubmitEvent).submitter as HTMLElement;
  if (event.target.id === "discover-form") {
    discovered = demoPage(source);
    discoveryFeedback = discovered ? "找到一个演示候选。" : "请输入 https://demo.example/preview。";
    render();
    document.querySelector<HTMLElement>("[name=source]")?.focus();
  }
  if (event.target.id === "configuration-form") {
    const next = { origin: draft.origin.trim(), cdn: draft.cdn.trim(), channel: draft.channel.trim(), account: draft.account.trim() };
    if (!validDomain(next.origin) || !validDomain(next.cdn) || !next.channel || !next.account) {
      invalid = true;
      configurationFeedback = "填写有效的主站、CDN 域名、频道和账户。";
      render();
      document.querySelector<HTMLElement>("[name=origin]")?.focus();
      return;
    }
    confirmConfig(next, opener, false);
  }
});
let previousPage = route();
window.addEventListener("hashchange", () => {
  if (previousPage !== route()) { query = ""; health = "all"; }
  previousPage = route();
  render();
  focusDestination();
});
render();
if (location.hash.includes("/")) focusDestination();

