
import { request, RequestError, type Candidate, type Discovery, type RendererConfig } from './api.js';
import { button, confirmDialog, description, dialog, element, form, input, message, node, notice, state, write } from './components.js';

type WriteConfig = Omit<RendererConfig, 'tokenPresent'> & { token: string };
type Changed = { config: RendererConfig; backup?: string | null };
type Operation = 'loading' | 'discover' | 'config' | 'rollback' | 'password' | 'logout';
const configFields = [['origin', 'originHost', '主站域名'], ['cdn', 'cdnHost', 'CDN 域名'],
  ['channel', 'channelId', '频道 ID'], ['account', 'accountId', '账户 ID']] as const;
let config: RendererConfig | undefined;
let operation: Operation | undefined;
let identified = false;
let reidentify = false;
let generation = 0;
let scanner: AbortController | undefined;
const backups = new Set<string>();

function controls(): void {
  button('save').disabled = !!operation || reidentify || !config;
  button('discover').disabled = !!operation;
  button('validate-config').disabled = !!operation || !config || reidentify;
  button('rollback').disabled = !!operation;
  button('password-open').disabled = !!operation;
  button('logout').disabled = !!operation;
  button('retry-config').hidden = !!operation || !!config;
}

async function perform(next: Operation, action: () => Promise<void>): Promise<void> {
  if (operation) return;
  operation = next;
  controls();
  try { await action(); }
  finally { operation = undefined; controls(); }
}

function readDraft(): WriteConfig {
  return { originHost: input('origin').value.trim(), cdnHost: input('cdn').value.trim(),
    channelId: input('channel').value.trim(), accountId: input('account').value.trim(), token: input('render-token').value.trim() };
}
function updateDirty(): void {
  const draft = readDraft();
  element('config-dirty', HTMLElement).hidden = !config || (!draft.token &&
    configFields.every(([,key]) => draft[key] === config?.[key]));
}
function validationLabel(kind: 'pending' | 'pass' | 'fail', text: string): void {
  state(element('config-validation', HTMLElement), kind === 'pass' ? 'healthy' : kind === 'fail' ? 'error' : 'unknown', text);
}
function edited(): void {
  validationLabel('pending', '等待验证');
  updateDirty();
}
function fill(data: RendererConfig): void {
  config = data;
  for (const [id,key] of configFields) input(id).value = data[key];
  input('render-token').value = '';
  write('token-hint', data.tokenPresent ? '留空保留已配置的 Token' : '请输入上游 Token');
  const complete = configFields.every(([,key]) => Boolean(data[key])) && data.tokenPresent;
  state(element('config-completeness', HTMLElement), complete ? 'healthy' : 'unconfigured', complete ? '配置完整' : '配置待补全');
  element('applied-config', HTMLElement).replaceChildren(
    ...configFields.map(([,key,label]) => description(label, data[key] || '—')),
    description('Token', data.tokenPresent ? '已配置' : '未配置'),
  );
  state(element('config-state', HTMLElement), 'healthy', '已读取');
  updateDirty();
}
async function readConfig(): Promise<{config: RendererConfig}> {
  return request<{config: RendererConfig}>('config', undefined, AbortSignal.timeout(5000));
}
async function load(): Promise<void> {
  await perform('loading', async () => {
    for (const [id] of configFields) input(id).disabled = true;
    input('render-token').disabled = true;
    try { fill((await readConfig()).config); }
    catch (err) {
      state(element('config-state', HTMLElement), 'error', '读取失败');
      notice('operation', message(err));
    } finally {
      for (const [id] of configFields) input(id).disabled = false;
      input('render-token').disabled = false;
    }
  });
}
async function mutation<T extends object>(path: string, payload: object, signal?: AbortSignal): Promise<T & { message?: string }> {
  try { return await request<T>(path, payload, signal); }
  catch (err) {
    // A consumed nonce can be refreshed for the next intentional action.
    // A rejected mutation is never replayed by the client.
    if (err instanceof RequestError && err.status === 403) {
      try { await readConfig(); } catch { /* Preserve the original error. */ }
    }
    throw err;
  }
}
function describeCandidate(candidate: Candidate): HTMLDivElement {
  const row = node('div');
  const pick = node('button', candidate.host, 'link');
  pick.type = 'button';
  pick.disabled = !candidate.compatible || (candidate.verified && !candidate.valid) || candidate.host === input('origin').value;
  pick.addEventListener('click', () => {
    if (operation) return;
    input('cdn').value = candidate.host;
    edited();
  });
  const label = !candidate.compatible ? '路径待适配' : candidate.valid ? '已验证' : candidate.verified ? '验证失败' : '未验证';
  const badge = node('span', undefined, 'status');
  state(badge, candidate.valid ? 'healthy' : 'unknown', label);
  row.append(pick, badge, node('small', candidate.types.join(' / ')));
  return row;
}
function present(result: Discovery): void {
  identified = true;
  reidentify = false;
  input('origin').value = result.sourceHost;
  input('cdn').value = result.recommendedHost;
  input('channel').value = result.channelId;
  input('account').value = result.accountId;
  input('render-token').value = result.token;
  write('token-hint', result.token ? '已提取本次 Token，可在应用前替换' : '请输入本次渲染 Token');
  const area = element('discovery-result', HTMLElement);
  const warnings = result.warnings.map(warning => node('p', warning, 'notice'));
  const candidates = node('div', undefined, 'data-list');
  candidates.append(...result.candidates.map(describeCandidate));
  area.replaceChildren(...warnings, candidates);
  edited();
}
function changedSource(): void {
  generation++;
  scanner?.abort();
  if (identified || reidentify) {
    reidentify = true;
    element('discovery-result', HTMLElement).replaceChildren(node('p', '识别地址已变更。重新识别后可保存。', 'notice'));
    validationLabel('pending', '等待重新识别');
  }
  controls();
}
async function discover(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  await perform('discover', async () => {
    if (identified) reidentify = true;
    const current = ++generation;
    const abort = new AbortController();
    scanner = abort;
    const result = element('discovery-result', HTMLElement);
    result.replaceChildren(node('p', '正在验证网页与静态资源…', 'notice'));
    try {
      // The server returns partial results when its 22-second scan budget expires.
      const out = await mutation<{ result: Discovery }>('discover', {
        sourceUrl: input('source').value, evidenceUrl: input('evidence').value,
      }, AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]));
      if (current === generation) present(out.result);
    } catch (err) {
      if (current === generation) result.replaceChildren(node('p', message(err), 'notice'));
    } finally { scanner = undefined; }
  });
}
function reportApplied(data: Changed & { message?: string }): void {
  if (data.backup) {
    input('backup').value = data.backup;
    if (!backups.has(data.backup)) {
      backups.add(data.backup);
      const select = node('button', data.backup, 'link');
      select.type = 'button';
      select.addEventListener('click', () => {
        if (operation) return;
        input('backup').value = select.textContent ?? '';
        input('backup').focus();
      });
      const row = node('li');
      row.append(select);
      element('configuration-history', HTMLElement).prepend(row);
    }
  }
  identified = reidentify = false;
  fill(data.config);
  validationLabel('pass', '配置已通过服务端验证');
  state(element('config-state', HTMLElement), 'healthy', '应用成功');
  notice('operation', (data.message ?? '操作完成') + (data.backup ? ' · 备份 ' + data.backup : ''), 'healthy');
}
function validate(data: WriteConfig): boolean {
  if (!form('config-form').reportValidity()) return false;
  if (!data.originHost || !data.cdnHost || !data.channelId || !data.accountId) {
    validationLabel('fail', '请输入主站、CDN 域名、频道和账户。');
    return false;
  }
  if ((identified || !config?.tokenPresent) && !data.token) {
    validationLabel('fail', '请填写当前配置所需的 Token。');
    input('render-token').focus();
    return false;
  }
  validationLabel('pass', '必填字段已填写。应用时由服务端校验域名和配置并重载。');
  return true;
}
async function save(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const old = config;
  if (!old || operation || reidentify) return;
  const data = readDraft();
  if (!validate(data)) return;
  await perform('config', async () => {
    if (!await confirmDialog('核对上游配置', [
      ...configFields.map(([,key,label]): [string,string] => [label, old[key] + ' → ' + data[key]]),
      ['Token', data.token ? '替换' : '保留'],
    ])) return;
    await apply('config', data);
  });
  button('save').focus({preventScroll:true});
}
async function rollback(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const backup = input('backup').value.trim();
  if (!backup || operation) return;
  await perform('rollback', async () => {
    if (!await confirmDialog('恢复配置备份', [['备份标识', backup]])) return;
    await apply('rollback', { backup });
  });
  button('rollback').focus({preventScroll:true});
}
async function apply(path: 'config' | 'rollback', data: object): Promise<void> {
  state(element('config-state', HTMLElement), 'loading', '应用中');
  notice('operation', '');
  const fields = [...configFields.map(([id])=>id), 'render-token', 'source', 'evidence', 'backup'];
  for (const id of fields) input(id).readOnly = true;
  try {
    const result = await mutation<Changed>(path, data, AbortSignal.timeout(85000));
    reportApplied(path === 'rollback' ? {...result, message: '回滚完成 · ' + (result.message ?? '配置已恢复')} : result);
  }
  catch (err) {
    state(element('config-state', HTMLElement), 'error', '应用失败');
    validationLabel('fail', '服务端未确认本次应用。');
    notice('operation', message(err));
  } finally { for (const id of fields) input(id).readOnly = false; }
}
async function changePassword(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  await perform('password', async () => {
    const submit = button('password-submit');
    submit.disabled = true;
    notice('password-error', '');
    try {
      await mutation('password', { currentPassword: input('current-password').value, newPassword: input('new-password').value }, AbortSignal.timeout(15000));
      form('password-form').reset();
      location.replace('/login');
    } catch (err) { notice('password-error', message(err)); }
    finally { submit.disabled = false; }
  });
}
export function initializeConfiguration(): void {
  void load();
  button('retry-config').addEventListener('click', () => void load());
  button('validate-config').addEventListener('click', () => { if (!operation && config && !reidentify) validate(readDraft()); });
  form('config-form').addEventListener('submit', event => void save(event));
  form('rollback-form').addEventListener('submit', event => void rollback(event));
  form('discover-form').addEventListener('submit', event => void discover(event));
  for (const [id] of configFields) input(id).addEventListener('input', edited);
  input('render-token').addEventListener('input', edited);
  input('source').addEventListener('input', changedSource);
  input('evidence').addEventListener('input', changedSource);
  const preferences = element('preferences', HTMLDetailsElement);
  preferences.addEventListener('keydown', event => {
    if (event.key === 'Escape' && preferences.open) {
      preferences.open = false;
      preferences.querySelector('summary')?.focus();
    }
  });
  const password = dialog('password-dialog');
  button('password-open').addEventListener('click', () => {
    if (operation) return;
    form('password-form').reset();
    notice('password-error', '');
    password.showModal();
  });
  password.addEventListener('cancel', event => { if (operation === 'password') event.preventDefault(); });
  password.addEventListener('close', () => form('password-form').reset());
  button('password-cancel').addEventListener('click', () => { if (!operation) password.close(); });
  form('password-form').addEventListener('submit', event => void changePassword(event));
  button('logout').addEventListener('click', () => void perform('logout', async () => {
    try {
      await mutation('logout', {}, AbortSignal.timeout(5000));
      location.replace('/login');
    } catch (err) { notice('console-feedback', message(err)); }
  }));
}
