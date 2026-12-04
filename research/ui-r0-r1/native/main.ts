import "./neutral.css";
import { presets, sample, clock, number, duration, type Preset } from "./telemetry.js";
import { alerts, badge, button, connections, dataList, diagnostics, escape, icon, jump, metrics, quality,
  statusStrip, systemOverview, traffic } from "./views.js";
import { configAction, configInput, configSubmit, configuration, dirty, resetConfiguration } from "./config.js";

const root = document.querySelector<HTMLDivElement>("#app")!;
const labels = { overview:"运行总览", connections:"共享连接", traffic:"缓存与流量", health:"系统诊断", configuration:"上游配置" };
type Page = keyof typeof labels;
type Theme = "dark" | "light" | "system";
type Nav = "side" | "top" | "compact";
type Modal = { title: string; description: string; body: string; opener: HTMLElement; confirm?:()=>void; sheet?: boolean };
const themes = {dark:"深色", light:"浅色", system:"跟随系统"};
const navigation = {side:"A · 侧边栏 5 页",top:"B · 顶部 5 页",compact:"C · 顶部 3 页"};
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
const pref = "overseas-cache-ui-review.";
function readPreference(key: string) {
  try { return localStorage.getItem(pref + key); } catch { return null; }
}
function savePreference(key: string, value: string) {
  try { localStorage.setItem(pref + key,value); } catch { /* preview remains usable without storage */ }
}
const savedTheme = readPreference("theme");
const savedNav = readPreference("navigation");
let theme: Theme = savedTheme === "light" || savedTheme === "system" ? savedTheme : "dark";
let navigationMode: Nav = savedNav === "side" || savedNav === "compact" ? savedNav : "top";
let signedIn = false;
let rotated = false;
let query = "";
let filter = "all";
let preset: Preset = "business";
let tick = 0;
let snapshot = sample(preset,tick);
let currentPage: Page | undefined;
let inputAnchor: string | undefined;
const pageCopy: Record<Page,string> = {
  overview:"从当前业务异常开始，核对连接、流量和本机状态。",
  connections:"按频道查看海外连接与应用握手。",
  traffic:"按访问日志采样窗查看缓存和上游请求。",
  health:"核对本机服务、管理入口、恢复与证据时效。",
  configuration:"演练网页识别、配置差异与回滚。",
};
function applyTheme() {
  document.documentElement.dataset.theme = theme === "system" ? systemTheme.matches ? "dark" : "light" : theme;
}
applyTheme();
systemTheme.addEventListener("change",applyTheme);

function options<T extends string>(choices: Record<T,string>, selected: T) {
  return Object.entries(choices).map(([value,label]) => '<option value="' + value + '"' + (value===selected ? " selected" : "")
    + '>' + escape(String(label)) + '</option>').join("");
}
function href(page: string, anchor?: string) {
  if (navigationMode === "compact" && (page === "connections" || page === "traffic")) {
    return "#overview/" + (anchor ?? (page === "connections" ? "connections-panel" : "traffic-panel"));
  }
  return "#" + page + (anchor ? "/" + anchor : "");
}
function currentRoute() {
  const [route, anchor] = location.hash.slice(1).split("/");
  let page = (Object.hasOwn(labels,route) ? route : "overview") as Page;
  let target = anchor;
  if (navigationMode === "compact" && (page==="connections" || page==="traffic")) {
    target ??= page==="connections" ? "connections-panel" : "traffic-panel";
    page = "overview";
  }
  return { page, target };
}
function navigationLinks() {
  const page = currentRoute().page;
  const routes = Object.entries(labels).filter(([key])=>navigationMode!=="compact" || (key!=="connections" && key!=="traffic"));
  return routes.map(([key,label])=>'<a href="'+href(key)+'" data-nav-page="'+key+'"'+(key===page?' aria-current="page"':'')+'>'+label+'</a>').join("");
}
function userMenu() {
  return '<details class="preferences" id="preferences"><summary class="button">演示账户 ' + icon("settings") + '</summary>'
    + '<div class="popover"><label>主题<select id="theme" aria-label="主题" class="select">' + options(themes,theme) + '</select></label>'
    + '<label>导航布局<select id="navigation" aria-label="导航布局" class="select">' + options(navigation,navigationMode) + '</select></label>'
    + button("修改密码","password") + button("退出登录","logout") + '</div></details>';
}
function toolbar() {
  const values = Object.fromEntries(Object.entries(presets).map(([key,value])=>[key,value[0]])) as Record<Preset,string>;
  return '<div class="toolbar"><div class="toolbar-group"><label><span>演示场景 </span><select id="preset" aria-label="演示场景" class="select">'
    + options(values,preset) + '</select></label>' + button(icon("refresh")+"立即刷新","refresh")
    + '<span id="refresh-feedback" class="sr-only" aria-live="polite"></span></div>'
    + '<div class="status-strip" data-live="status" aria-label="样本状态">' + statusStrip(snapshot) + '</div></div>';
}
function login() {
  currentPage = undefined;
  root.innerHTML = '<main class="login-shell"><section class="panel login-card"><div class="brand">' + icon("logo")
    + 'Overseas Cache</div><h1 id="login-heading" tabindex="-1">登录运维控制台</h1><p class="muted">使用演示账号预览控制台。</p>'
    + '<form id="login-form" class="fields"><label class="field-label">演示用户名<input class="field" name="username" required autocomplete="off" placeholder="operator"></label>'
    + '<label class="field-label">演示密码<input class="field" name="password" type="password" required autocomplete="off"></label>'
    + '<div class="actions"><button class="button primary" type="submit">登录</button>' + button("填入演示账号","demo-login") + '</div>'
    + '<p id="login-feedback" class="feedback" role="status"></p></form></section></main>';
}
function shell() {
  root.innerHTML = '<a class="skip" href="#page-title" data-action="skip">跳到主内容</a><div class="shell" data-nav="' + navigationMode + '">'
    + '<header class="masthead"><a class="brand" href="#overview">' + icon("logo") + 'Overseas Cache</a>'
    + '<nav class="nav" aria-label="主导航">' + navigationLinks() + '</nav><div class="mast-actions">' + userMenu() + '</div></header>'
    + '<div class="workspace"><main class="content">' + toolbar() + '<div id="page"></div><footer>UI-R1 设计预览 · 合成样本</footer></main></div></div>';
  paintPage(false);
}
function box(name: string) { return '<div data-live="' + name + '"></div>'; }
function filters() {
  return '<div class="filters"><label><span class="sr-only">搜索共享组</span><input type="search" id="query" class="field" value="'
    + escape(query) + '" placeholder="搜索频道、来源或模式"></label><label><span class="sr-only">筛选上游状态</span><select id="filter" class="select">'
    + options({all:"所有上游状态",ready:"握手就绪",pending:"未完成握手"},filter) + '</select></label></div>';
}
function pageLayout(page: Page) {
  if (page === "overview") return '<div class="overview">' + box("alerts") + box("metrics") + '<div class="overview-grid"><div class="stack">'
    + (navigationMode === "compact" ? filters() : "") + box("connections") + box("quality") + '</div><div class="stack">'
    + box("system") + box("traffic") + '</div></div></div>';
  if (page === "connections") return filters() + box("connections");
  if (page === "traffic") return box("traffic");
  if (page === "health") return '<div class="diagnostic-content" data-live="diagnostics"></div>';
  return configuration();
}
function focusDestination(target?: string) {
  const destination = target ? document.getElementById(target) : null;
  (destination ?? document.getElementById("page-title"))?.focus({preventScroll:true});
  if (destination) destination.scrollIntoView({block:"nearest"});
}
function paintPage(focus: boolean) {
  const { page, target } = currentRoute();
  const previous = currentPage;
  const container = document.querySelector<HTMLElement>("#page");
  if (!container) return;
  if (previous !== page && page !== "connections" && page !== "overview") { query = ""; filter = "all"; }
  if (previous !== page && page === "configuration") inputAnchor = undefined;
  currentPage = page;
  container.innerHTML = '<header class="page-head"><h1 id="page-title" tabindex="-1">' + labels[page] + '</h1><p>' + pageCopy[page] + '</p>'
    + (navigationMode==="compact" && page==="overview" ? '<div class="quick-nav">' + jump("定位共享连接",href("connections"))
      + jump("查看流量",href("traffic")) + '</div>' : '') + '</header>' + pageLayout(page);
  document.querySelectorAll<HTMLElement>("[data-nav-page]").forEach(link=>{
    if (link.dataset.navPage===page) link.setAttribute("aria-current","page");
    else link.removeAttribute("aria-current");
  });
  repaintSamples();
  if (focus || target) focusDestination(target);
}
function key(node: Node) { return node instanceof HTMLElement ? node.dataset.key || node.id : ""; }
function compatible(a: Node, b: Node) { return a.nodeType === b.nodeType && a.nodeName === b.nodeName; }
function morph(parent: ParentNode, target: ParentNode) {
  let cursor = parent.firstChild;
  for (const next of Array.from(target.childNodes)) {
    const nextKey = key(next);
    let prior = cursor;
    if (nextKey && (!prior || key(prior)!==nextKey)) {
      prior = Array.from(parent.childNodes).find(node=>key(node)===nextKey && compatible(node,next)) ?? null;
    }
    if (!prior || !compatible(prior,next) || (!nextKey && key(prior))) {
      parent.insertBefore(next.cloneNode(true),cursor);
      continue;
    }
    if (prior !== cursor) parent.insertBefore(prior,cursor);
    if (prior instanceof Element && next instanceof Element) {
      for (const attribute of Array.from(prior.attributes)) if (!next.hasAttribute(attribute.name)) prior.removeAttribute(attribute.name);
      for (const {name,value} of Array.from(next.attributes)) if (prior.getAttribute(name)!==value) prior.setAttribute(name,value);
      morph(prior,next);
    } else if (prior.nodeValue!==next.nodeValue) { prior.nodeValue=next.nodeValue; }
    cursor=prior.nextSibling;
  }
  while (cursor) {
    const old = cursor;
    cursor = cursor.nextSibling;
    old.parentNode?.removeChild(old);
  }
}
const fragments = new WeakMap<Element,string>();
function patch(name: string, markup: string) {
  const element=document.querySelector('[data-live="'+name+'"]');
  if (!element || fragments.get(element)===markup) return;
  const before = document.activeElement;
  const inside = before instanceof HTMLElement && element.contains(before);
  const template=document.createElement("template");
  template.innerHTML=markup;
  morph(element,template.content);
  if (inside && before instanceof HTMLElement && before.isConnected && document.activeElement!==before) before.focus({preventScroll:true});
  if (inside && !before?.isConnected) {
    const fallback = element.querySelector<HTMLElement>(".panel[tabindex]") ?? document.getElementById("page-title");
    fallback?.focus({preventScroll:true});
  }
  fragments.set(element,markup);
}
function repaintSamples() {
  patch("status",statusStrip(snapshot));
  if (currentPage==="overview") {
    patch("alerts",alerts(snapshot,href,true));
    patch("metrics",metrics(snapshot));
    patch("connections",connections(snapshot,query,filter,navigationMode==="compact",href));
    patch("quality",quality(snapshot));
    patch("system",systemOverview(snapshot,href));
    patch("traffic",traffic(snapshot,navigationMode==="compact",href));
  } else if (currentPage==="connections") patch("connections",connections(snapshot,query,filter,true,href));
  else if (currentPage==="traffic") patch("traffic",traffic(snapshot,true,href));
  else if (currentPage==="health") patch("diagnostics",diagnostics(snapshot,href));
}
function refresh() {
  const x = scrollX, y = scrollY;
  snapshot = sample(preset,++tick);
  repaintSamples();
  if (scrollY!==y || scrollX!==x) window.scrollTo({left:x,top:y,behavior:"instant"});
}
window.setInterval(()=>{ if (signedIn && document.visibilityState!=="hidden") refresh(); },4000);

function dialog(opts: Modal) {
  const el = document.createElement("dialog");
  if (opts.sheet) el.className="sheet";
  el.setAttribute("aria-labelledby","modal-title");
  el.setAttribute("aria-describedby","modal-description");
  el.innerHTML = '<div class="dialog-head"><div><h2 id="modal-title">' + escape(opts.title)
    + '</h2><p id="modal-description" class="muted">' + escape(opts.description) + '</p></div>'
    + '<button type="button" class="button" aria-label="关闭对话框" data-close>' + icon("close") + '</button></div>'
    + opts.body + '<div class="actions"><button type="button" class="button" data-close autofocus>'
    + (opts.confirm || opts.body.includes('id="password-form"') ? "取消" : "关闭") + '</button>'
    + (opts.confirm ? '<button type="button" class="button primary" data-confirm>确认模拟</button>' : '') + '</div>';
  el.querySelectorAll("[data-close]").forEach(button=>button.addEventListener("click",()=>el.close()));
  el.querySelector("[data-confirm]")?.addEventListener("click",()=>el.close("confirm"));
  el.addEventListener("close",()=>{
    el.remove();
    const fallback = document.querySelector<HTMLElement>("#page-title");
    (opts.opener.isConnected ? opts.opener : fallback)?.focus({preventScroll:true});
    if (el.returnValue==="confirm") opts.confirm?.();
  },{once:true});
  document.body.append(el);
  el.showModal();
  el.querySelector<HTMLElement>("[autofocus]")?.focus();
  return el;
}
function inspect(opener: HTMLElement) {
  const group = snapshot.status.groups.find(group=>group.channel===opener.dataset.channel);
  if (!group) return;
  dialog({ title:"连接详情",description:group.channel + " · 打开时快照 " + clock(snapshot.status.generatedAt),
    body:dataList([["来源",group.origin],["渲染模式",group.mode],["海外 WebSocket",group.upstreamConnected ? "已连接" : "未连接"],
      ["应用握手",group.upstreamReady ? "就绪" : "等待握手"],["已握手 / 客户端",number(group.acknowledgedClients)+" / "+number(group.localClients)],
      ["队列消息",number(group.queuedMessages)],["重连累计",number(group.reconnects)],["上游代数",number(group.generation)],
      ["连接时长",duration(group.connectedSeconds)]]),opener,sheet:true });
}
const fixturePassword = () => rotated ? "demo-password-02" : "demo-password-01";
function logout() {
  signedIn=false;
  resetConfiguration();
  login();
  document.getElementById("login-heading")?.focus();
}
function password(opener: HTMLElement) {
  const el = dialog({title:"修改演示密码",description:"演示值仅用于当前标签页。成功后回到登录页。",opener,
    body:'<form class="fields" id="password-form"><label class="field-label">当前演示密码<input type="password" class="field" name="current" required autocomplete="off"></label>'
      + '<label class="field-label">新演示密码<input type="password" class="field" name="next" required autocomplete="off"><small>使用 '
      + (rotated ? "demo-password-01" : "demo-password-02") + '</small></label><p id="password-feedback" class="feedback" role="status" data-tone="bad"></p>'
      + '<button type="submit" class="button primary">保存演示密码</button></form>'});
  el.querySelector("form")?.addEventListener("submit",event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget as HTMLFormElement);
    if (form.get("current")!==fixturePassword() || form.get("next")!==(rotated ? "demo-password-01" : "demo-password-02")) {
      el.querySelector("#password-feedback")!.textContent="请检查当前演示密码与新演示值。";
      return;
    }
    rotated=!rotated;
    el.close();
    logout();
    document.querySelector("#login-feedback")!.textContent="演示密码已更新，请重新登录。";
  });
}
function repaintConfig() {
  if (currentPage!=="configuration") return;
  const container=document.querySelector<HTMLElement>("#page");
  if (!container) return;
  const el=container.querySelector<HTMLElement>(".config-grid");
  if (el) el.outerHTML=configuration();
  if (inputAnchor) container.querySelector<HTMLElement>(inputAnchor)?.focus({preventScroll:true});
}
root.addEventListener("click",event=>{
  if (!(event.target instanceof Element)) return;
  const control=event.target.closest<HTMLElement>("[data-action]");
  if (!control) return;
  switch (control.dataset.action) {
    case "skip": event.preventDefault(); focusDestination(); break;
    case "demo-login": {
      const form=document.querySelector<HTMLFormElement>("#login-form")!;
      (form.elements.namedItem("username") as HTMLInputElement).value="operator";
      (form.elements.namedItem("password") as HTMLInputElement).value=fixturePassword();
      form.querySelector<HTMLElement>('[type="submit"]')?.focus();
      break;
    }
    case "refresh": refresh(); document.querySelector("#refresh-feedback")!.textContent="已更新样本 " + String(tick); break;
    case "group": inspect(control); break;
    case "password": password(control); break;
    case "logout":
      if (dirty()) dialog({ title:"退出演示会话",description:"退出将丢弃当前未保存的演示配置。",body:"",opener:control,confirm:logout });
      else logout();
      break;
    default:
      inputAnchor='#config-form button[type="submit"]';
      configAction(control.dataset.action ?? "",control,dialog,repaintConfig);
  }
});
root.addEventListener("input",event=>{
  const field=event.target;
  if (!(field instanceof HTMLInputElement)) return;
  if (field.id==="query") { query=field.value; repaintSamples(); }
  else if (currentPage==="configuration") configInput(field);
});
root.addEventListener("change",event=>{
  const field=event.target;
  if (!(field instanceof HTMLSelectElement)) return;
  if (field.id==="theme") { theme=field.value as Theme; applyTheme(); savePreference("theme",theme); }
  else if (field.id==="navigation") {
    navigationMode=field.value as Nav;
    savePreference("navigation",navigationMode);
    const frame=root.querySelector<HTMLElement>(".shell")!;
    frame.dataset.nav=navigationMode;
    frame.querySelector(".nav")!.innerHTML=navigationLinks();
    const route=currentRoute();
    if (currentPage==="configuration") return;
    if (currentPage==="overview" || currentPage!==route.page) paintPage(false);
  } else if (field.id==="preset") {
    preset=field.value as Preset; tick=0; snapshot=sample(preset,tick); repaintSamples();
  } else if (field.id==="filter") { filter=field.value; repaintSamples(); }
  else if (currentPage==="configuration") configInput(field);
});
root.addEventListener("submit",event=>{
  const form=event.target;
  if (!(form instanceof HTMLFormElement)) return;
  event.preventDefault();
  if (form.id==="login-form") {
    const data=new FormData(form);
    if (data.get("username")!=="operator" || data.get("password")!==fixturePassword()) {
      const area=document.querySelector<HTMLElement>("#login-feedback")!;
      area.dataset.tone="bad";
      area.textContent="演示账号或密码不正确。";
      return;
    }
    signedIn=true;
    shell();
    focusDestination(currentRoute().target);
    return;
  }
  inputAnchor='#config-form button[type="submit"]';
  const opener=(event as SubmitEvent).submitter as HTMLElement | null;
  configSubmit(form,opener ?? form.querySelector<HTMLElement>("button[type=submit]")!,dialog,repaintConfig);
});
root.addEventListener("keydown",event=>{
  const menu=document.querySelector<HTMLDetailsElement>("#preferences");
  if (event.key==="Escape" && menu?.open && event.target instanceof Node && menu.contains(event.target)) {
    menu.open=false;
    menu.querySelector("summary")?.focus();
  }
});
window.addEventListener("hashchange",()=>{
  if (!signedIn) return;
  const {page,target}=currentRoute();
  if (page!==currentPage) { paintPage(true); if (!target) window.scrollTo(0,0); }
  else focusDestination(target);
});
login();

