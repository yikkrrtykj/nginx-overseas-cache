import { badge, button, dataList, escape } from "./views.js";

const fields = [["originHost","主站域名"],["cdnHost","CDN 域名"],["channelId","频道 ID"],["accountId","账户 ID"]] as const;
type Field = typeof fields[number][0];
type Config = Record<Field,string> & { tokenPresent: boolean };
type Backup = { id: string; config: Config; action: string };
type Dialog = (options: { title: string; description: string; body: string; opener: HTMLElement; confirm?: () => void })=>void;
const initial: Config = { originHost: "renderer-eu.example",cdnHost:"assets-eu.example",channelId:"main-stage",accountId:"broadcast-demo",tokenPresent:true };
const candidate: Config = { originHost:"renderer-ap.example",cdnHost:"assets-ap.example",channelId:"preview",accountId:"broadcast-demo",tokenPresent:true };
const model = {
  applied: { ...initial }, draft: { ...initial }, backups: [] as Backup[], message: "", failure: false,
  discovery: "", source: "", resource: "", discovered: false, identified: false, changedSource: false, fakeToken: false,
  result: "success", pending: false, time: 0,
};

export function dirty() {
  return fields.some(([field])=>model.applied[field]!==model.draft[field]) || model.fakeToken || model.identified;
}
export function resetConfiguration() {
  Object.assign(model,{ applied:{...initial}, draft:{...initial},backups:[],message:"",failure:false,discovery:"",
    source:"",resource:"",discovered:false,identified:false,changedSource:false,fakeToken:false,result:"success",pending:false,time:0 });
}
function header(title: string, right = "") {
  return '<header class="panel-head"><h2>' + title + '</h2>' + right + '</header>';
}
function field(label: string, name: string, value: string, settings: {
  type?: "text" | "password"; required?: boolean; maxLength: number; placeholder?: string;
}) {
  return '<label class="field-label">' + label + '<input class="field" autocomplete="off" name="' + name
    + '" type="' + (settings.type ?? "text") + '" value="' + escape(value) + '" maxlength="' + settings.maxLength + '"'
    + (settings.required ? " required" : "") + (settings.placeholder ? ' placeholder="' + escape(settings.placeholder) + '"' : "")
    + '></label>';
}
export function configuration() {
  const output = model.message ? escape(model.message) : "";
  const config = fields.map(([key,label]) => field(label,key,model.draft[key],{required:true,maxLength:key.endsWith("Host") ? 253 : 128}));
  const readonly = model.pending ? " disabled" : "";
  const history = model.backups.length ? '<ul class="history">' + model.backups.map(item =>
    '<li><div><strong>' + escape(item.id) + '</strong><small>' + escape(item.action + " · " + item.config.originHost)
    + '</small></div>' + button("选择回滚", "history", "outline", 'data-id="' + item.id + '"' + readonly) + '</li>').join("") + '</ul>'
    : '<p class="muted">应用演示配置后，此处显示本次会话生成的备份。</p>';
  return '<div class="config-grid"><div class="stack"><section class="panel">' + header("Renderer 参数",'<span id="dirty-indicator">' + dirtBadge() + '</span>')
    + '<form id="config-form" class="fields">' + config[0] + config[1] + '<div class="field-grid">' + config[2] + config[3] + '</div>'
    + '<label class="field-label">Token<input class="field" name="token" type="password" autocomplete="new-password" maxlength="512" placeholder="仅接受 DEMO-TOKEN">'
    + '<small id="token-help">' + tokenHelp() + '</small></label>'
    + '<label class="field-label">模拟应用结果<select class="select" name="outcome" aria-label="模拟应用结果"><option value="success">成功</option><option value="failure"'
    + (model.result==="failure" ? " selected" : "") + '>失败</option></select></label><div class="actions"><button class="button primary" type="submit"'
    + readonly + '>核对变更</button>' + button("丢弃草稿","discard","outline",readonly) + '</div>'
    + '<p id="configuration-feedback" class="feedback" role="status" data-tone="' + (model.failure ? "bad" : "good") + '">' + output + '</p></form></section>'
    + '<section class="panel">' + header("配置历史与回滚") + history
    + '<form id="rollback-form" class="fields form-space">' + field("备份标识","backup","",{required:true,maxLength:120,placeholder:"admin-demo-01"})
    + '<div class="actions"><button class="button" type="submit"' + readonly + '>核对回滚</button></div></form></section></div>'
    + '<div class="stack"><section class="panel">' + header("网页识别")
    + '<form id="discover-form" class="fields"><p class="muted">示例网页 https://demo.example/preview · 资源 https://demo.example/assets/view.js</p>'
    + field("原始网页地址","source",model.source,{type:"password",required:true,maxLength:4096})
    + field("F12 资源地址（可选）","resource",model.resource,{type:"password",maxLength:4096})
    + '<div class="actions"><button class="button" type="submit"' + readonly + '>模拟识别</button></div>'
    + '<p id="discovery-feedback" class="feedback" role="status" data-tone="' + (model.discovered ? "good" : "bad") + '">' + escape(model.discovery) + '</p>'
    + (model.discovered ? '<div class="tile" id="candidate"><h3>' + candidate.cdnHost + '</h3><small>可用候选 · 频道 preview</small>'
      + button("填入候选配置","candidate","outline",readonly) + '</div>' : '') + '</form></section></div></div>';
}
function tokenHelp() {
  return model.identified || !model.applied.tokenPresent ? "填写本次识别的演示 Token。" : "留空保留已配置的 Token。输入演示值将替换 Token。";
}
function dirtBadge() {
  return dirty() ? badge("未保存修改","warn") : badge("已同步");
}
function feedback(message: string, failed = false) {
  model.message = message;
  model.failure = failed;
  const area = document.querySelector<HTMLElement>("#configuration-feedback");
  if (area) { area.textContent = message; area.dataset.tone = failed ? "bad" : "good"; }
}
export function configInput(input: HTMLInputElement | HTMLSelectElement) {
  if (input.name === "outcome") model.result = input.value;
  if (fields.some(([key])=>input.name === key)) model.draft[input.name as Field] = input.value;
  if (input.name === "token") model.fakeToken = input.value !== "";
  if (input.name === "source" || input.name === "resource") {
    const pathname = input.name === "source" ? "/preview" : "/assets/view.js";
    model[input.name] = demoUrl(input.value,pathname) ? input.value : "";
    if (model.discovered || model.identified) {
      model.discovered = false;
      model.changedSource = model.identified;
      model.discovery = "识别地址已变更，请重新识别。";
      const area = document.querySelector("#discovery-feedback");
      if (area) area.textContent = model.discovery;
      document.querySelector<HTMLElement>("#candidate")?.setAttribute("hidden","");
    }
  }
  const badge = document.querySelector("#dirty-indicator");
  if (badge) badge.innerHTML = dirtBadge();
}
function validDomain(value: string) {
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+example$/i.test(value);
}
function demoUrl(value: string, pathname: string) {
  try {
    const url = new URL(value);
    return url.origin === "https://demo.example" && url.pathname === pathname && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}
function commit(next: Config, kind: string, repaint: ()=>void) {
  if (model.pending) return;
  model.pending = true;
  feedback("正在模拟" + kind + "…");
  document.querySelectorAll<HTMLButtonElement>("#config-form button, #rollback-form button, #discover-form button, .history button")
    .forEach(button=>button.disabled=true);
  window.setTimeout(()=>{
    if (!model.pending) return;
    model.pending = false;
    if (model.result === "failure") {
      feedback("应用失败 · 模拟预检拒绝，当前配置和历史未变更。",true);
      document.querySelectorAll<HTMLButtonElement>("#config-form button, #rollback-form button, #discover-form button, .history button")
        .forEach(button=>button.disabled=false);
    } else {
      const id = "admin-demo-" + String(++model.time).padStart(2,"0");
      model.backups.unshift({ id, config: model.applied, action: kind + "前的备份" });
      model.applied = { ...next };
      model.draft = { ...next };
      model.fakeToken = model.identified = model.changedSource = false;
      feedback(kind === "回滚" ? "已恢复演示配置。" : "已应用演示配置。");
      repaint();
    }
  },500);
}
function rollback(item: Backup | undefined, opener: HTMLElement, show: Dialog, repaint: ()=>void) {
  if (!item) { feedback("未找到本次演示生成的备份。",true); return; }
  show({ title:"核对模拟回滚", description:"将恢复选定的演示配置，并为当前配置生成备份。",
    body:dataList([["备份标识",item.id],["目标主站",item.config.originHost]]),opener,confirm:()=>commit(item.config,"回滚",repaint) });
}
export function configAction(action: string, opener: HTMLElement, show: Dialog, repaint: ()=>void) {
  if (model.pending) return;
  if (action === "candidate" && model.discovered) {
    model.identified = true;
    model.changedSource = false;
    model.fakeToken = false;
    model.draft = { ...candidate };
    feedback("候选已填入，请填写演示 Token 并核对差异。");
    repaint();
    document.querySelector<HTMLElement>('[name="token"]')?.focus();
  }
  if (action === "history") rollback(model.backups.find(item=>item.id===opener.dataset.id),opener,show,repaint);
  if (action === "discard" && dirty()) show({ title:"丢弃未保存修改",description:"恢复到当前会话的已应用配置。",body:"",opener,confirm:()=>{
    model.draft = {...model.applied};
    model.fakeToken = model.identified = model.changedSource = false;
    feedback("已丢弃草稿。");
    repaint();
  }});
}
export function configSubmit(form: HTMLFormElement, opener: HTMLElement, show: Dialog, repaint: ()=>void) {
  if (model.pending) return;
  const data = new FormData(form);
  if (form.id === "discover-form") {
    const source = String(data.get("source") ?? "");
    const resource = String(data.get("resource") ?? "");
    model.discovered = demoUrl(source,"/preview") && (!resource || demoUrl(resource,"/assets/view.js"));
    model.source = model.discovered ? source : "";
    model.resource = model.discovered ? resource : "";
    if (!model.discovered) model.changedSource = model.identified;
    model.discovery = model.discovered ? "找到一个演示候选。" : "请核对示例网页和 F12 资源地址。";
    const token = document.querySelector<HTMLInputElement>('[name="token"]');
    repaint();
    const currentToken = document.querySelector<HTMLInputElement>('[name="token"]');
    if (currentToken && token) currentToken.value = token.value;
    document.querySelector<HTMLElement>('#discover-form button[type="submit"]')?.focus();
    return;
  }
  if (form.id === "rollback-form") {
    rollback(model.backups.find(item=>item.id===data.get("backup")),opener,show,repaint);
    return;
  }
  if (form.id !== "config-form") return;
  if (model.changedSource) { feedback("请先重新识别并填入候选，再核对变更。",true); return; }
  const next = { ...model.applied };
  for (const [key] of fields) next[key] = model.draft[key].trim();
  if (!validDomain(next.originHost) || !validDomain(next.cdnHost) || !next.channelId || !next.accountId) {
    feedback("填写有效的 .example 主站与 CDN 域名、频道和账户。",true);
    form.querySelector<HTMLElement>('[name="originHost"]')?.focus();
    return;
  }
  const token = String(data.get("token") ?? "");
  if ((token && token !== "DEMO-TOKEN") || ((model.identified || !model.applied.tokenPresent) && !token)) {
    feedback("请输入约定的合成 Token DEMO-TOKEN。",true);
    form.querySelector<HTMLElement>('[name="token"]')?.focus();
    return;
  }
  const changes = fields.filter(([k])=>model.applied[k]!==next[k]).map(([k,label])=>[label,model.applied[k]+" → "+next[k]] as const);
  if (!changes.length && !token) { feedback("当前没有待应用的变更。"); return; }
  next.tokenPresent = Boolean(token) || model.applied.tokenPresent;
  show({ title:"核对配置变更",description:"确认后模拟应用，当前会话将生成可回滚备份。",
    body:dataList([...changes,["Token", token ? "替换" : "保留"]]),opener,confirm:()=>commit(next,"应用",repaint) });
}

