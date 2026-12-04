export const navigation = [
  { id: "overview", title: "运行总览", icon: "grid", copy: "查看转发、请求样本和当前运维告警。" },
  { id: "connections", title: "共享连接", icon: "links", copy: "查看各频道的上游握手、客户端、队列和重连。" },
  { id: "traffic", title: "缓存与流量", icon: "chart", copy: "查看 Nginx 访问日志样本和上游请求趋势。" },
  { id: "health", title: "系统诊断", icon: "pulse", copy: "核对本机服务、告警证据和恢复门禁。" },
  { id: "configuration", title: "上游配置", icon: "settings", copy: "在演示环境预览网页识别、配置变更与回滚。" },
] as const;

export type Page = typeof navigation[number]["id"];
export const scenarios = [
  ["warning", "上游握手异常"], ["healthy", "运行正常"], ["collecting", "正在采集"],
  ["stale", "样本过期"], ["recovering", "正在恢复"], ["empty", "无活跃连接"],
  ["failed", "本机服务故障"], ["unavailable", "采集不可用"], ["unconfigured", "尚未配置"],
] as const;
export type Scenario = typeof scenarios[number][0];
export type Tone = "ok" | "warn" | "bad" | "quiet" | "info";
export type Status = { label: string; tone: Tone };
export const ok: Status = { label: "运行正常", tone: "ok" };
export const waiting: Status = { label: "等待采样", tone: "quiet" };
export const up: Status = { label: "握手就绪", tone: "ok" };
export const down: Status = { label: "正在重连", tone: "warn" };

export type Group = { id: string; origin: string; channel: string; mode: string; clients: number; ack: number;
  queue: number; reconnects: number; ready: boolean; generation: number; connectedFor: string };
const groupFixture: Group[] = [
  { id: "stage", origin: "renderer-eu.example", channel: "main-stage", mode: "Live", clients: 24, ack: 21, queue: 3, reconnects: 4, ready: false, generation: 5, connectedFor: "—" },
  { id: "world", origin: "renderer-eu.example", channel: "world-feed", mode: "Live", clients: 18, ack: 18, queue: 0, reconnects: 0, ready: true, generation: 1, connectedFor: "02:14:18" },
  { id: "clean", origin: "renderer-eu.example", channel: "clean-feed", mode: "Live", clients: 12, ack: 12, queue: 0, reconnects: 0, ready: true, generation: 1, connectedFor: "02:14:12" },
  { id: "preview", origin: "renderer-ap.example", channel: "preview", mode: "Preview", clients: 10, ack: 10, queue: 0, reconnects: 0, ready: true, generation: 1, connectedFor: "01:56:03" },
];
export const periods = ["12:10", "12:15", "12:20", "12:25", "12:30", "12:35"];
export const bars = [118, 164, 147, 211, 179, 196];
export const cacheCounts = [["HIT", 4560], ["MISS", 639], ["BYPASS", 41]] as const;
export const pressure = 62;
export const format = (value: number) => value.toLocaleString("en-US");
export const connectionStatus = (group: Group) => group.ready ? up : down;

type Notice = { title: string; body: string; category: string; target: Page; anchor?: string; tone: Tone };
type Fixture = { health: Status; freshness: string; phase: string; time: string; connections: Status;
  groups: Group[]; traffic: boolean; disk: boolean; incident?: Notice };
const baseline: Fixture = {
  health: { label: "本机正常", tone: "ok" }, freshness: "样本有效", phase: "稳定运行", time: "12:40:08",
  connections: { label: "快照有效", tone: "ok" }, groups: groupFixture, traffic: true, disk: true,
};
function notice(title: string, body: string, target: Page, tone: Tone, category: string, anchor?: string): Notice {
  return { title, body, category, target, anchor, tone };
}
export function fixture(scenario: Scenario): Fixture {
  switch (scenario) {
    case "warning":
      return { ...baseline, incident: notice("主舞台上游正在重连", "main-stage 有 3 台客户端仍在等待握手。", "connections", "warn", "业务告警", "group-stage") };
    case "healthy":
      return { ...baseline, groups: groupFixture.map(group => ({ ...group, ack: group.clients, queue: 0, reconnects: 0, ready: true, connectedFor: group.id === "stage" ? "02:14:20" : group.connectedFor })) };
    case "empty":
      return { ...baseline, groups: [], connections: { label: "无活跃连接", tone: "quiet" } };
    case "unconfigured":
      return { ...baseline, groups: [], connections: { label: "未配置", tone: "quiet" }, incident: notice("尚未配置 Renderer", "填写主站、CDN 与频道参数后可继续检查业务。", "configuration", "info", "配置状态") };
    case "collecting":
      return { ...baseline, health: waiting, freshness: "尚未采样", phase: "采集中", time: "—",
        connections: waiting, groups: [], traffic: false, disk: false,
        incident: notice("正在等待第一份运行样本", "采集完成后会显示连接数、请求样本和服务状态。", "health", "info", "采集状态", "service-health") };
    case "stale":
      return { ...baseline, health: { label: "健康未知", tone: "quiet" }, freshness: "样本过期", time: "12:38:54",
        connections: { label: "样本过期", tone: "warn" }, groups: [], traffic: false, disk: false,
        incident: notice("运行样本已过期", "最后样本距当前超过 60 秒，等待新的采集结果。", "health", "warn", "采集告警", "evidence") };
    case "recovering":
      return { ...baseline, health: { label: "健康未知", tone: "quiet" }, phase: "正在恢复",
        connections: { label: "等待恢复", tone: "quiet" }, groups: [], traffic: false,
        incident: notice("Nginx 正在恢复", "恢复门禁显示正在验证启动条件，转发状态待确认。", "health", "warn", "恢复状态", "evidence") };
    case "failed":
      return { ...baseline, health: { label: "服务故障", tone: "bad" }, connections: { label: "不可用", tone: "bad" },
        groups: [], traffic: false, incident: notice("Nginx 主进程启动失败", "最新 systemd 样本确认失败。", "health", "bad", "系统告警", "service-health") };
    case "unavailable":
      return { ...baseline, health: { label: "健康未知", tone: "quiet" }, freshness: "采集不可用", time: "—",
        groups: [], connections: { label: "状态读取失败", tone: "bad" }, traffic: false, disk: false,
        incident: notice("诊断数据读取失败", "目前无法判断本机服务状态。", "health", "bad", "读取错误", "evidence") };
  }
}
export function groupMetrics(data: Fixture) {
  const visible = data.connections.tone === "ok" || data.connections.label === "无活跃连接";
  const clients = data.groups.reduce((sum, group) => sum + group.clients, 0);
  const upstreams = data.groups.filter(group => group.ready).length;
  const ack = data.groups.reduce((sum, group) => sum + group.ack, 0);
  const number = (value: number) => visible ? format(value) : "—";
  return [
    { label: "内网客户端", value: number(clients), icon: "users", note: "本机 Fanout 客户端" },
    { label: "海外连接", value: number(upstreams), icon: "globe", note: "已连接的上游 WebSocket" },
    { label: "活跃共享组", value: number(data.groups.length), icon: "links", note: "按来源、身份与模式隔离" },
    { label: "已确认握手", value: number(ack), icon: "check", note: visible ? "共 " + format(clients) + " 台客户端" : "已发送 join_res" },
  ];
}
export function qualityMetrics(data: Fixture) {
  const valid = data.connections.tone === "ok" || data.connections.label === "无活跃连接";
  const reconnects = data.groups.reduce((sum, group) => sum + group.reconnects, 0);
  return [["上游重连", valid ? format(reconnects) : "—"], ["慢端断开", valid ? "0" : "—"],
    ["队列溢出", valid ? "0" : "—"]] as const;
}
export function services(scenario: Scenario): { name: string; detail: string; status: Status }[] {
  const missing = ["collecting", "stale", "unavailable"].includes(scenario);
  const missingStatus = scenario === "collecting" ? waiting : { label: "未知", tone: "quiet" as const };
  return [
    { name: "Nginx", detail: "反向代理与缓存", status: missing ? missingStatus : scenario === "failed" ?
      { label: "启动失败", tone: "bad" } : scenario === "recovering" ? { label: "正在恢复", tone: "warn" } : ok },
    { name: "Fanout", detail: "WebSocket 共享转发", status: missing ? missingStatus : ok },
    { name: "Admin", detail: "管理控制台与采集", status: missing ? missingStatus : ok },
  ];
}
export type Config = { origin: string; cdn: string; channel: string; account: string };
export const initialConfig: Config = {
  origin: "renderer-eu.example", cdn: "assets-eu.example", channel: "main-stage", account: "broadcast-demo",
};
export const candidate: Config = {
  origin: "renderer-ap.example", cdn: "assets-ap.example", channel: "preview", account: "broadcast-demo",
};
export const configFields = [["origin","主站域名"], ["cdn","CDN 域名"], ["channel","频道 ID"], ["account","账户 ID"]] as const;
export function differences(current: Config, proposed: Config) {
  return configFields.filter(([key]) => current[key] !== proposed[key]);
}
export function validDomain(value: string) {
  return /^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(value);
}
export function demoPage(value: string): boolean {
  try { const url = new URL(value); return url.protocol === "https:" && url.hostname === "demo.example" && url.pathname === "/preview" && !url.search && !url.hash && !url.username && !url.password; }
  catch { return false; }
}
export function route(): Page {
  const hash = location.hash.slice(1).split("/")[0];
  return navigation.find(item => item.id === hash)?.id ?? "overview";
}
export function filterGroups(groups: Group[], query: string, health: string) {
  const term = query.trim().toLowerCase();
  return groups.filter(group =>
    (group.channel + " " + group.origin + " " + group.mode).toLowerCase().includes(term)
    && (health === "all" || group.ready === (health === "ready")));
}

