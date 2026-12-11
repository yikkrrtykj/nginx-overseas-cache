export type EvidenceState = "current" | "retained" | "aging" | "expired" | "unknown";
export type Tone = "good" | "warn" | "bad" | "neutral";
export type Evidence = { state: EvidenceState; observedAt?: string; ageMs?: number; sampleFailed?: boolean };
export type ServiceId = "nginx" | "admin" | "fanout" | "diagnostics" | "config-helper" | "config-socket" | "recovery";
type Lifecycle = "running" | "failed" | "listening" | "standby" | "completed" | "starting" | "recovering" | "unknown";
type Version = "verified" | "mismatch" | "unverified" | "not-applicable";
export type ServiceHealth = { id: ServiceId; lifecycle: Lifecycle; version: Version; versionRetained?: boolean; evidence: Evidence };
type ServiceCounters = { id: ServiceId; automaticRestarts?: number; executableIdentity?: "PASS" | "FAIL" | "UNKNOWN" };
type CheckId = "pending-install" | "pending-config" | "recovery-gate" | "original-snapshot";
type Check = { id: CheckId; result: "PASS" | "WARN" | "FAIL" | "UNKNOWN" | "UNVERIFIED"; evidence: Evidence };
type Listener = { scope: "lan" | "loopback"; state: "available" | "unavailable"; reason: string; observedAt: string; currentBoot: boolean };
type Maintenance = { observedAt: string; aptDailyTimer: string; aptUpgradeTimer: string; periodicUnattendedUpgrade: string;
  securityUpdates: string; serviceRestarts: string; automaticReboot: string; activity: string; rebootRequired: string; customRestartPolicy?: boolean };
type Disk = { totalBytes: number; availableBytes: number; pressureBytes: number; pressurePercent: number;
  usedBytes?: number; reservedBytes?: number; evidence: Evidence };
export type Alert = { id: string; severity: "error" | "warning"; component: string; reasonCode: string; targetId: string; evidence: Evidence };
export type Diagnostics = {
  serverTime: string; generatedAt?: string; installedVersion?: string; installedCommit?: string; architecture: string;
  uptimeSeconds?: number; rendererConfigured?: boolean; services: ServiceCounters[];
  health: { state: "healthy" | "warning" | "error" | "unknown"; phase: "steady" | "collecting" | "recovering";
    sample: Evidence; services: ServiceHealth[]; checks: Check[]; alerts: Alert[]; disk?: Disk };
  management?: { policy: string; listeners: Listener[]; requiresAuthorization: boolean; policyPreserved: boolean };
  recovery?: { phase: string; current: boolean; observedAt: string };
  maintenance?: Maintenance;
};
export type Group = { origin: string; channel: string; mode: string; localClients: number; acknowledgedClients: number; upstreamConnected: boolean;
  upstreamReady: boolean; queuedMessages: number; reconnects: number; generation: number; connectedSeconds?: number };
export type Status = { available: boolean; state: "healthy" | "empty" | "unconfigured" | "stale" | "unavailable" | "degraded";
  generatedAt?: string; localClients?: number; upstreamConnections?: number; activeHubs?: number; acknowledgedClients?: number;
  savedUpstreamConnections?: number; reconnects?: number; slowDisconnects?: number; queueOverflows?: number; uptimeSeconds?: number; goroutines?: number;
  quality?: { alertCode?: "upstream-degraded"; recentGrowth: string[] }; groups: Group[] };
type Traffic = { state: "healthy" | "unavailable" | "stale" | "empty"; observedAt?: string; windowFrom?: string; windowThrough?: string;
  entries?: number; errors?: number; responseBytes?: number; upstreamRequests?: number; sampleBounded?: boolean;
  counts?: { HIT: number; MISS: number; BYPASS: number };
  points?: { time: string; upstreamRequests: number }[] };
export type Snapshot = { diagnostics: Diagnostics; status: Status; traffic: Traffic; transportFailed: boolean };
type Inputs = { activity: "live" | "empty" | "unconfigured"; business: "ready" | "degraded"; nginx: "running" | "failed" | "recovering";
  cache: "normal" | "pressure" | "critical" | "retained"; evidence: "current" | "partial" | "expired" | "collecting";
  image: "verified" | "unverified" | "mismatch" | "retained"; lan: "available" | "fallback"; maintenance: "idle" | "apt";
  transport: "ok" | "failed" };
const defaults: Inputs = { activity: "live", business: "ready", nginx: "running", cache: "normal", evidence: "current",
  image: "verified", lan: "available", maintenance: "idle", transport: "ok" };
export const presets = {
  live: ["正常业务", {}], empty: ["正常空载", { activity: "empty" }], business: ["上游握手异常", { business: "degraded" }],
  nginx: ["Nginx 故障", { nginx: "failed" }], disk: ["容量风险", { cache: "critical" }],
  stale: ["采样过期", { evidence: "expired" }], partial: ["单项采样过期", { evidence: "partial", cache: "retained" }],
  maintenance: ["维护策略", { maintenance: "apt" }], fallback: ["管理入口回退", { lan: "fallback" }],
  mismatch: ["运行映像不一致", { image: "mismatch" }], retained: ["历史错误保留", { image: "retained", evidence: "partial" }],
  multi: ["多故障组合", { nginx: "failed", business: "degraded", cache: "critical", evidence: "partial", image: "retained", lan: "fallback" }],
  collecting: ["采集中", { evidence: "collecting" }], recovery: ["恢复中", { nginx: "recovering" }],
  unavailable: ["请求失败", { transport: "failed" }], unconfigured: ["未配置", { activity: "unconfigured" }],
  cycle: ["自动故障演练", {}],
} satisfies Record<string, [string, Partial<Inputs>]>;
export type Preset = keyof typeof presets;
const sequence: Preset[] = ["live","live","business","nginx","partial","unavailable","recovery","live"];

export const names: Record<ServiceId, string> = { nginx: "Nginx", admin: "Admin", fanout: "Fanout", diagnostics: "Diagnostics",
  "config-helper": "Config Helper", "config-socket": "Config Socket", recovery: "Recovery Service" };
export const evidenceLabels: Record<EvidenceState, string> = { current: "当前", retained: "上次观测", aging: "采样延迟",
  expired: "证据过期", unknown: "证据不足" };
export const lifeLabels: Record<Lifecycle, string> = { running: "运行中", failed: "故障", listening: "监听中", standby: "待命",
  completed: "已完成", starting: "启动中", recovering: "正在恢复", unknown: "状态未知" };
export const versionLabels: Record<Version, string> = { verified: "运行映像已验证", mismatch: "运行映像不一致",
  unverified: "运行映像未验证", "not-applicable": "映像验证不适用" };
export const checkLabels: Record<CheckId, string> = { "pending-install": "安装事务", "pending-config": "配置事务",
  "recovery-gate": "Recovery Gate", "original-snapshot": "原始快照完整性" };
const epoch = Date.parse("2026-12-04T12:40:00Z");
const gib = 1024 ** 3;
export function sample(preset: Preset, tick: number): Snapshot {
  const active = preset === "cycle" ? sequence[tick % sequence.length] : preset;
  const input = { ...defaults, ...presets[active][1] };
  const now = epoch + tick * 4000;
  const time = (ageSeconds = 0) => new Date(now - ageSeconds * 1000).toISOString();
  const failed = input.transport === "failed";
  const expired = input.evidence === "expired";
  const collecting = input.evidence === "collecting";
  const current: Evidence = { state: "current", observedAt: time(2), ageMs: 2000 };
  const evidence = (state: EvidenceState, age: number): Evidence => ({ state, observedAt: time(age), ageMs: age * 1000,
    sampleFailed: state === "retained" || failed });
  const sampleEvidence = collecting ? { state: "unknown" as const } : failed ? evidence("retained", 16) : expired ? evidence("expired", 78) : current;
  const stable = !expired && !collecting && !failed;
  const diskEvidence = input.cache === "retained" ? evidence("retained", 25) : stable ? current : sampleEvidence;
  const serviceIds = Object.keys(names) as ServiceId[];
  const life: Record<ServiceId, Lifecycle> = { nginx: input.nginx, fanout: "running", admin: "running", diagnostics: "running",
    "config-helper": "standby", "config-socket": "listening", recovery: input.nginx === "recovering" ? "recovering" : "standby" };
  const recentMismatch = input.image === "mismatch" || input.image === "retained";
  const systemServices: ServiceHealth[] = serviceIds.map(id => ({
    id, lifecycle: life[id], evidence: id === "diagnostics" && input.evidence === "partial" ? evidence("expired", 68) : sampleEvidence,
    version: id === "admin" ? recentMismatch ? "mismatch" : input.image === "unverified" ? "unverified" : "verified"
      : id === "diagnostics" ? "unverified" : id === "fanout" ? "verified" : "not-applicable",
    versionRetained: id === "admin" && input.image === "retained",
  }));
  const disk = collecting ? undefined : (() => {
    const totalBytes = 100 * gib;
    const availableBytes = (input.cache === "critical" ? 7 : input.cache === "pressure" || input.cache === "retained" ? 18 : 38) * gib;
    const pressureBytes = totalBytes - availableBytes;
    return { totalBytes, availableBytes, pressureBytes, pressurePercent: pressureBytes / totalBytes * 100,
      usedBytes: pressureBytes - 4 * gib, reservedBytes: 4 * gib, evidence: diskEvidence };
  })();
  const alerts: Alert[] = [];
  function alert(component: string, reasonCode: string, targetId: string, severity: Alert["severity"], from = current) {
    alerts.push({ id: component + "." + reasonCode, severity, component, reasonCode, targetId, evidence: from });
  }
  if (input.nginx === "failed") alert("nginx","service-unavailable","service-nginx","error");
  if (recentMismatch) alert("admin","version-mismatch","service-admin","error",input.image === "retained" ? evidence("retained", 25) : current);
  if (input.evidence === "partial") alert("diagnostics","sample-expired","service-diagnostics","error",evidence("expired", 68));
  if (expired) alert("sample","sample-expired","diag-freshness","error",sampleEvidence);
  if (failed) alert("browser","api-unavailable","diag-freshness","error",sampleEvidence);
  if (input.nginx === "recovering") alert("nginx","service-transition","diag-recovery","warning");
  if (input.lan === "fallback") alert("management","management-partial","diag-management","warning");
  if (disk && disk.evidence.state === "current" && disk.pressurePercent >= 75) {
    alert("cache",disk.pressurePercent >= 90 ? "disk-critical" : "disk-pressure","diag-cache",disk.pressurePercent >= 90 ? "error" : "warning");
  }
  alerts.sort((a,b) => a.severity === b.severity ? a.id.localeCompare(b.id) : a.severity === "error" ? -1 : 1);
  const checks: Check[] = (Object.keys(checkLabels) as CheckId[]).map(id => ({
    id, evidence: sampleEvidence, result: id === "recovery-gate" && input.nginx === "recovering" ? "WARN"
      : id === "original-snapshot" && input.maintenance === "apt" ? "UNVERIFIED" : "PASS",
  }));
  const diagnostics: Diagnostics = {
    installedVersion: "v2.0.0-rc.4", installedCommit: "dca34e4aeb1c4467f46552363dc693fddfba2768", architecture: "amd64",
    serverTime: time(), generatedAt: sampleEvidence.observedAt, uptimeSeconds: stable ? 334160 + tick * 4 : undefined,
    rendererConfigured: input.activity !== "unconfigured",
    services: serviceIds.map(id => ({ id, automaticRestarts: id === "nginx" ? 3 : id === "admin" ? 1 : id === "fanout" || id === "diagnostics" ? 0 : undefined })),
    health: { state: collecting || failed ? "unknown" : alerts.some(a=>a.severity === "error") ? "error" : alerts.length ? "warning" : "healthy",
      phase: collecting ? "collecting" : input.nginx === "recovering" ? "recovering" : "steady", sample: sampleEvidence, services: systemServices, checks, alerts, disk },
    recovery: collecting ? undefined : { phase: input.nginx === "recovering" ? "waiting-dns" : "recovered",
      current: input.nginx === "recovering", observedAt: time(input.nginx === "recovering" ? 2 : 3760) },
    management: collecting ? undefined : { policy: "pinned-lan", requiresAuthorization: input.lan === "fallback", policyPreserved: true,
      listeners: [{ scope: "lan", state: input.lan === "fallback" ? "unavailable" : "available",
        reason: input.lan === "fallback" ? "approved-subnet-unavailable" : "pinned-lan", observedAt: time(stable ? 4 : 78), currentBoot: true },
      { scope:"loopback",state:"available",reason:"configured-address",observedAt:time(stable ? 4 : 78),currentBoot:true }] },
    maintenance: collecting ? undefined : { observedAt: time(stable ? 49 : 139), aptDailyTimer: "active", aptUpgradeTimer: "active",
      periodicUnattendedUpgrade: "enabled", securityUpdates: "enabled", serviceRestarts: input.maintenance === "apt" ? "list-only" : "automatic",
      automaticReboot: "false", activity: input.maintenance === "apt" ? "active" : "idle", rebootRequired: input.maintenance === "apt" ? "true" : "false" },
  };
  const degraded = input.business === "degraded";
  const groupSeeds = [["main-stage",24], ["world-feed",18], ["clean-feed",12], ["preview",10]] as const;
  const groups: Group[] = stable && input.activity === "live" ? groupSeeds.map(([channel, count], index) => {
    const localClients = count + (index === 0 ? tick % 5 : 0);
    const upstreamReady = index !== 0 || !degraded;
    return { channel, origin: index === 3 ? "renderer-ap.example" : "renderer-eu.example", mode: index === 3 ? "Preview" : "Live",
      localClients, acknowledgedClients: localClients - (upstreamReady ? 0 : 3), upstreamConnected: true, upstreamReady,
      queuedMessages: upstreamReady ? 0 : 3, reconnects: upstreamReady ? 0 : 4 + tick % 3,
      generation: upstreamReady ? 1 : 5 + tick % 3, connectedSeconds: 7200 + tick * 4 + index };
  }) : [];
  const available = stable && input.activity !== "unconfigured";
  const clients = groups.reduce((total, group) => total + group.localClients, 0);
  const status: Status = { available, groups, generatedAt: sampleEvidence.observedAt,
    state: failed || collecting ? "unavailable" : expired ? "stale" : input.activity === "unconfigured" ? "unconfigured"
      : input.activity === "empty" ? "empty" : degraded ? "degraded" : "healthy",
    ...(available ? { localClients: clients, upstreamConnections: groups.filter(g => g.upstreamConnected).length, activeHubs: groups.length,
      acknowledgedClients: groups.reduce((n,g)=>n+g.acknowledgedClients,0), savedUpstreamConnections: Math.max(0,clients-groups.length),
      uptimeSeconds: 18337 + tick * 4, reconnects: degraded ? 4 + tick % 3 : 8, slowDisconnects: 2, queueOverflows: 0, goroutines: 32 + groups.length * 3,
      quality: { alertCode: degraded ? "upstream-degraded" : undefined, recentGrowth: degraded ? ["reconnects"] : [] } } : {}),
  };
  const windowThrough = new Date(Math.floor(now / 300000) * 300000).toISOString();
  const windowFrom = new Date(Date.parse(windowThrough) - 1800000).toISOString();
  const points = [118,164,147,211,179,196].map((count,i)=>({
    time: new Date(Date.parse(windowFrom)+i*300000).toISOString(), upstreamRequests: count + (i === 5 ? tick % 7 : 0),
  }));
  const traffic: Traffic = !stable ? { state: expired ? "stale" : "unavailable", observedAt: sampleEvidence.observedAt }
    : input.activity !== "live" ? { state: "empty", observedAt: time(3), windowFrom, windowThrough, entries: 0, upstreamRequests: 0 }
    : { state: "healthy", observedAt: time(3), windowFrom, windowThrough, sampleBounded: true, entries: 5240 + tick % 19, errors: input.nginx === "failed" ? 12 : 0,
      responseBytes: 1954210112 + tick * 8192, upstreamRequests: points.reduce((total,point)=>total+point.upstreamRequests,0),
      counts: { HIT: 4560 + tick % 19, MISS: 639, BYPASS: 41 }, points };
  return { diagnostics, status, traffic, transportFailed: failed };
}

export const number = (v?: number) => v === undefined ? "—" : new Intl.NumberFormat("en-US").format(v);
export const clock = (v?: string) => v ? v.slice(11,19) + " UTC" : "—";
export const volume = (v?: number) => v === undefined ? "—" : v >= gib ? (v / gib).toFixed(1) + " GiB" : (v / (1024 ** 2)).toFixed(1) + " MiB";
export function duration(seconds?: number) {
  if (seconds === undefined) return "—";
  const day = Math.floor(seconds / 86400);
  const hour = Math.floor(seconds / 3600) % 24;
  const minute = Math.floor(seconds / 60) % 60;
  return (day ? day + " 天 " : "") + hour + " 小时 " + minute + " 分";
}

