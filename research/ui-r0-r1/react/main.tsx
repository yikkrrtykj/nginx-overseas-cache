import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "../shared/theme.css";
import {
  bars, cacheCounts, candidate, configFields, connectionStatus, demoPage, differences, filterGroups,
  fixture, format, groupMetrics, initialConfig, navigation, periods, pressure, qualityMetrics, route, scenarios, services,
  validDomain, type Config, type Group, type Scenario,
} from "../shared/demo";
import { icons } from "../shared/icons";
import { Badge, Button, Card, CardHeader } from "./ui/primitives";
import { Overlay } from "./ui/dialog";

type Data = ReturnType<typeof fixture>;
type OverlayState = { mode: "sheet" | "modal"; title: string; description: string; body: ReactNode;
  opener: HTMLElement; confirm?: () => void };

function Icon({ name }: { name: string }) {
  return <svg className="icon" aria-hidden="true" viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: icons[name] ?? "" }} />;
}
function Jump({ title, target, outline }: { title: string; target: string; outline?: boolean }) {
  return <Button asChild variant={outline ? "outline" : "ghost"}><a href={"#" + target}>{title}<Icon name="arrow" /></a></Button>;
}
function Pairs({ values }: { values: ReadonlyArray<readonly [string, string | number]> }) {
  return <dl className="kv">{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
function Incident({ data }: { data: Data }) {
  const alert = data.incident;
  if (!alert) return null;
  return <div className="notice" role="status" data-tone={alert.tone}>
    <div className="notice-main"><Icon name="alert" /><div>
      <div className="notice-title"><span>{alert.title}</span><Badge status={{ label: alert.category, tone: alert.tone }} /></div>
      <p>{alert.body}</p>
    </div></div>
    <Jump title={alert.target === "connections" ? "查看连接" : "查看详情"} target={alert.target + (alert.anchor ? "/" + alert.anchor : "")} outline />
  </div>;
}
function Metrics({ data }: { data: Data }) {
  return <section className="metrics" aria-label="连接指标">
    {groupMetrics(data).map(metric => <Card className="metric" key={metric.label}>
      <div className="metric-header"><span>{metric.label}</span><span className="metric-icon"><Icon name={metric.icon} /></span></div>
      <strong>{metric.value}</strong><p>{metric.note}</p>
    </Card>)}
  </section>;
}
function Connections({ data, full, inspect }: { data: Data; full: boolean; inspect: (group: Group, opener: HTMLElement) => void }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const rows = filterGroups(data.groups, query, status);
  const count = data.groups.length ? "显示 " + rows.length + " / " + data.groups.length + " 组" : "Fanout 快照";
  return <Card className={full ? "" : "page-compact"}>
    <CardHeader title="共享连接" description="按来源、频道与模式查看 WebSocket 共享组" action={<Badge status={data.connections} />} />
    {full && <div className="filters">
      <label className="search"><Icon name="search" /><span className="sr-only">搜索共享组</span>
        <input className="field" type="search" placeholder="搜索频道、来源或模式" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label><span className="sr-only">筛选上游状态</span>
        <select className="select" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="all">所有上游状态</option><option value="ready">握手就绪</option><option value="reconnecting">正在重连</option>
        </select></label>
    </div>}
    <div className="table-wrap" role="region" aria-label="共享连接表格" tabIndex={0}>
      <table><thead><tr>
        <th scope="col">频道 / 来源</th><th scope="col" className="optional">模式</th><th scope="col">上游状态</th>
        <th scope="col" className="num">已握手 / 客户端</th><th scope="col" className="num optional">队列</th>
        <th scope="col" className="num optional">重连</th>
      </tr></thead><tbody>
        {rows.map(group => <tr key={group.id}>
          <td><button type="button" className="table-link" id={"group-" + group.id} onClick={event => inspect(group, event.currentTarget)}>{group.channel}</button><small>{group.origin}</small></td>
          <td className="optional">{group.mode}</td><td><Badge status={connectionStatus(group)} /></td>
          <td className="num">{group.ack} / {group.clients}</td><td className="num optional">{group.queue}</td>
          <td className="num optional">{group.reconnects}</td>
        </tr>)}
        {!rows.length && <tr><td className="empty" colSpan={6}>{data.groups.length ? "没有匹配的共享组" : data.connections.label}</td></tr>}
      </tbody></table>
    </div>
    <div className="table-foot"><span aria-live="polite">{count}</span>
      {full ? <span>连接数来源于 Fanout</span> : <Jump title="查看共享连接" target="connections" />}</div>
  </Card>;
}
function Traffic({ data, full }: { data: Data; full: boolean }) {
  const metrics = [["样本请求","5,240"],["缓存命中率","87.0%"],["响应量","1.8 GiB"],["上游请求","1,015"]];
  return <Card>
    <CardHeader title="缓存与流量" description="Nginx 访问日志样本" action={data.traffic && <span className="window">12:10–12:40 UTC</span>} />
    {data.traffic ? <>
      <div className="mini-metrics">{metrics.map(([label, value]) => <div className="mini-metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
      <div className="chart" role="group" aria-label="上游请求趋势">
        <div className="chart-label"><strong>上游请求趋势</strong><span>5 分钟 / 格</span></div>
        <div className="bars">{bars.map((count, index) => <div key={periods[index]} className="bar" role="img" aria-label={periods[index] + "，" + count + " 次请求"}>
          <span aria-hidden="true">{count}</span><div className="bar-fill" style={{ "--height": count / 260 * 100 + "%" } as CSSProperties} />
        </div>)}</div>
        <div className="periods" aria-hidden="true">{periods.map(time => <span key={time}>{time}</span>)}</div>
      </div>
      {full && <Pairs values={cacheCounts.map(([label, count]) => [label, format(count)])} />}
    </> : <p className="empty">暂无可用流量样本</p>}
  </Card>;
}
function Quality({ data }: { data: Data }) {
  return <Card className="quality">
    <CardHeader title="连接质量" description="本次 Fanout 启动以来累计" />
    <div className="mini-metrics">{qualityMetrics(data).map(([label, value]) =>
      <div className="mini-metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
  </Card>;
}
function Diagnostics({ data, scenario, full }: { data: Data; scenario: Scenario; full: boolean }) {
  return <>
    <Card className="health-card focus-target" id="service-health" tabIndex={-1}>
      <CardHeader title="本机服务" description="进程和缓存卷状态" action={full ? <Badge status={data.health} /> : <Jump title="打开诊断" target="health" />} />
      <div className="service-list">{services(scenario).map(service => <div className="service" key={service.name}>
        <div className="service-name"><Icon name="server" /><strong>{service.name}</strong><small>{service.detail}</small></div><Badge status={service.status} />
      </div>)}</div>
      <div className="disk"><div className="disk-title"><span>缓存卷空间压力</span><strong>{data.disk ? pressure + "%" : "—"}</strong></div>
        {data.disk && <progress max={100} value={pressure} aria-label="缓存卷空间压力" />}
      </div>
    </Card>
    {full && <Card className="focus-target" id="evidence" tabIndex={-1}>
      <CardHeader title="采样与恢复证据" />
      <Pairs values={[["采样状态",data.freshness],["最后样本",data.time === "—" ? "—" : data.time + " UTC"],["恢复阶段",data.phase],
        ["Recovery Gate",scenario === "recovering" ? "待验证" : data.freshness === "样本有效" ? "已通过" : "未知"],
        ["安装版本","v2.0.0-rc.4 · 演示"],["可用缓存卷空间",data.disk ? "38 GiB" : "—"]]} />
    </Card>}
  </>;
}
function Configuration({ show }: { show: (value: OverlayState) => void }) {
  const [applied, setApplied] = useState({ ...initialConfig });
  const [draft, setDraft] = useState({ ...initialConfig });
  const [backup, setBackup] = useState<Config | null>(null);
  const [status, setStatus] = useState({ text: "", failed: false });
  const [source, setSource] = useState("");
  const [discovery, setDiscovery] = useState<"idle" | "found" | "failed">("idle");
  const originRef = useRef<HTMLInputElement>(null);
  function preview(next: Config, opener: HTMLElement, rollback = false) {
    const changes = differences(applied, next);
    if (!changes.length) { setStatus({ text: "当前没有待应用的变更。", failed: false }); return; }
    show({
      mode: "modal", title: rollback ? "核对模拟回滚" : "核对配置变更", description: "确认后更新本页演示数据。",
      body: <Pairs values={changes.map(([key, label]) => [label, applied[key] + " → " + next[key]])} />, opener,
      confirm: () => {
        setBackup(applied); setApplied(next); setDraft(next);
        setStatus({ text: rollback ? "已恢复演示配置。" : "已应用演示配置。", failed: false });
      },
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = { origin: draft.origin.trim(), cdn: draft.cdn.trim(), channel: draft.channel.trim(), account: draft.account.trim() };
    if (!validDomain(next.origin) || !validDomain(next.cdn) || !next.channel || !next.account) {
      setStatus({ text: "填写有效的主站、CDN 域名、频道和账户。", failed: true });
      originRef.current?.focus();
      return;
    }
    const opener = (event.nativeEvent as SubmitEvent).submitter as HTMLElement;
    preview(next, opener);
  }
  const fields = configFields.map(([name, label]) => <label className="field-label" key={name}>
    {label}<input ref={name === "origin" ? originRef : undefined} className="field" name={name}
      required maxLength={name === "origin" || name === "cdn" ? 253 : 128} spellCheck={false} autoComplete="off"
      value={draft[name]} onChange={event => setDraft({ ...draft, [name]: event.target.value })} />
  </label>);
  return <div className="forms">
    <Card><CardHeader title="Renderer 参数" description="变更仅作用于本页的演示数据。" />
      <form onSubmit={submit}>
        {fields.slice(0, 2)}<div className="field-grid">{fields.slice(2)}</div>
        <div className="field-label">Token<small>演示值已遮蔽</small></div>
        <div className="form-actions"><Button type="submit">核对变更</Button>
          <Button type="button" variant="outline" disabled={!backup} onClick={event => {
            if (backup) preview(backup, event.currentTarget, true);
          }}>模拟回滚</Button></div>
        <p className="feedback" role="status" data-tone={status.failed ? "bad" : "ok"}>{status.text}</p>
      </form>
    </Card>
    <Card><CardHeader title="网页识别" description="示例地址 https://demo.example/preview。" />
      <form onSubmit={event => { event.preventDefault(); setDiscovery(demoPage(source) ? "found" : "failed"); }}>
        <label className="field-label">原始网页地址<input className="field" name="source" type="url" required
          placeholder="https://demo.example/preview" value={source} onChange={event => setSource(event.target.value)} /></label>
        <div className="form-actions"><Button type="submit" variant="outline">模拟识别</Button></div>
        <p className="feedback" role="status" data-tone={discovery === "failed" ? "bad" : "ok"}>
          {discovery === "found" ? "找到一个演示候选。" : discovery === "failed" ? "请输入 https://demo.example/preview。" : ""}</p>
        {discovery === "found" && <div className="candidate"><strong>{candidate.origin}</strong><span>频道 {candidate.channel}</span>
          <Button type="button" variant="outline" onClick={() => {
            setDraft({ ...candidate }); setStatus({ text: "候选已填入，等待核对。", failed: false }); originRef.current?.focus();
          }}>填入候选配置</Button></div>}
      </form>
    </Card>
  </div>;
}
function App() {
  const [hash, setHash] = useState(location.hash);
  const [scenario, setScenario] = useState<Scenario>("warning");
  const [sample, setSample] = useState(0);
  const [opened, show] = useState<OverlayState | null>(null);
  const initial = useRef(true);
  const confirmed = useRef(false);
  const page = route();
  const nav = navigation.find(item => item.id === page)!;
  const data = fixture(scenario);

  useEffect(() => {
    const handler = () => setHash(location.hash);
    window.addEventListener("hashchange", handler);
    return () => window.removeEventListener("hashchange", handler);
  }, []);
  useEffect(() => {
    const anchor = hash.split("/")[1];
    if (!initial.current || anchor) {
      const destination = (anchor && document.getElementById(anchor)) || document.getElementById("page-title");
      destination?.focus();
      if (anchor) destination?.scrollIntoView({ block: "nearest" });
    }
    initial.current = false;
  }, [hash]);
  function inspect(group: Group, opener: HTMLElement) {
    show({ mode: "sheet", title: "连接详情", description: group.channel + " · " + group.origin, opener,
      body: <Pairs values={[["上游状态",connectionStatus(group).label],["渲染模式",group.mode],["已握手 / 客户端",group.ack + " / " + group.clients],
        ["队列消息",group.queue],["重连累计",group.reconnects],["上游代数",group.generation],["当前连接时长",group.connectedFor]]} />,
    });
  }
  return <>
    <a className="skip" href="#page-title" onClick={event => { event.preventDefault(); document.getElementById("page-title")?.focus(); }}>跳到主内容</a>
    <div className="frame"><aside className="sidebar">
      <a className="brand" href="#overview"><span className="brand-mark"><Icon name="logo" /></span><span>
        <span className="brand-title">Overseas Cache</span><span className="brand-note">Renderer 运维控制台</span></span></a>
      <p className="nav-label">运维工作台</p>
      <nav className="side-nav" aria-label="主导航">{navigation.map(item => <a key={item.id} className="side-link" href={"#" + item.id}
        aria-current={page === item.id ? "page" : undefined}><Icon name={item.icon} /><span>{item.title}</span></a>)}</nav>
      <div className="sidebar-foot"><Icon name="layers" /><div><strong>设计原型 · 演示数据</strong><small>React + shadcn/ui</small></div></div>
    </aside><div className="workspace">
      <header className="topbar">
        <div className="crumb"><span>运维工作台</span><Icon name="chevron" /><strong>{nav.title}</strong></div>
        <div className="toolbar"><label htmlFor="scenario">演示场景</label>
          <select id="scenario" className="select" aria-label="演示场景" value={scenario} onChange={event => setScenario(event.target.value as Scenario)}>
            {scenarios.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
          </select>
          <Button type="button" variant="outline" onClick={() => setSample(current => current + 1)}><Icon name="refresh" />刷新</Button>
        </div>
      </header>
      <main className="content"><div className="page-head">
        <div><h1 id="page-title" tabIndex={-1}>{nav.title}</h1><p>{nav.copy}</p></div>
        <div className="top-state" role="status"><Badge status={data.health} />
          <span className="meta">{data.freshness}{data.time === "—" ? "" : " · " + data.time + " UTC"}</span>
        </div>
      </div>
      {page === "overview" && <><Incident data={data} /><Metrics data={data} /><div className="work-grid">
        <div className="stack"><Connections key={"overview-" + scenario} full={false} data={data} inspect={inspect} /><Quality data={data} /></div>
        <div className="stack"><Traffic full={false} data={data} /><Diagnostics full={false} scenario={scenario} data={data} /></div>
      </div></>}
      {page === "connections" && <Connections key={"connections-" + scenario} full data={data} inspect={inspect} />}
      {page === "traffic" && <div className="detail-grid"><Traffic full data={data} /></div>}
      {page === "health" && <div className="detail-grid"><Diagnostics full scenario={scenario} data={data} /></div>}
      <div hidden={page !== "configuration"}><Configuration show={show} /></div>
      <footer className="bottom"><span>演示数据 · v2.0.0-rc.4</span><span aria-live="polite">{sample > 0 && "已刷新演示样本 · " + sample}</span></footer>
      </main>
    </div></div>
    {opened && <Overlay mode={opened.mode} title={opened.title} description={opened.description}
      dismiss={() => show(null)} restore={() => {
        const destination = confirmed.current ? document.querySelector<HTMLElement>(".forms button[type=submit]") : opened.opener;
        confirmed.current = false;
        destination?.focus();
      }}
      confirm={opened.confirm && (() => {
        confirmed.current = true;
        opened.confirm?.();
        show(null);
      })}>{opened.body}</Overlay>}
  </>;
}
createRoot(document.querySelector("#app")!).render(<App />);

