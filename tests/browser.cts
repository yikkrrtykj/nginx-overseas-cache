import type { SpawnOptions } from 'node:child_process';
import type { Browser, Page } from '../web/node_modules/playwright-core';
import type { Diagnostics, Evidence, Health, HealthAlert } from '../web/src/api.js';

const assert: typeof import('node:assert/strict') = require('node:assert/strict');
const { spawn } = require('node:child_process') as typeof import('node:child_process');
const { mkdir, mkdtemp, rm } = require('node:fs/promises') as typeof import('node:fs/promises');
const { tmpdir } = require('node:os') as typeof import('node:os');
const path = require('node:path') as typeof import('node:path');
const { chromium } = require('../web/node_modules/playwright-core') as typeof import('../web/node_modules/playwright-core');

const root = path.resolve(__dirname, '..');
const artifact = path.resolve(process.env.OVERSEAS_SCREENSHOTS || path.join(root, 'artifacts', 'browser'));
const executable = process.env.OVERSEAS_BROWSER_EXECUTABLE;
const sizes = [[1920, 1080], [1440, 900], [1366, 768], [1280, 720], [390, 844]] as const;
const oldPassword = 'Local browser fixture password';
const newPassword = 'Updated browser fixture password';

function launch(processPath: string, args: string[], opts: SpawnOptions) {
  const p = spawn(processPath, args, { ...opts, stdio: ['ignore', 'pipe', 'inherit'] });
  return { p, ready: new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Fixture startup timed out')), 30000);
    let logs = '';
    p.stdout?.on('data', out => {
      logs += out.toString();
      const match = logs.match(/BROWSER_READY (127\.0\.0\.1:\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve('http://' + match[1]);
      }
    });
    p.on('error', err => { clearTimeout(timer); reject(err); });
    p.on('exit', code => { clearTimeout(timer); reject(new Error('Fixture exited: ' + code + '\n' + logs)); });
  }) };
}

async function whenText(page: Page, selector: string, text: string) {
  await page.waitForFunction(([selector, value]) => document.querySelector(selector)?.textContent?.includes(value), [selector, text] as const);
}

async function login(page: Page, url: string, password: string) {
  await page.goto(url + '/login');
  await page.locator('#username').fill('admin');
  await page.locator('#password').fill(password);
  await page.locator('#password').press('Enter');
  await page.waitForURL(url + '/');
}

async function verifyHealthConsole(page: Page, url: string) {
  const observedAt = new Date().toISOString();
  const sample: Evidence = {state: 'current', ageMs: 5000, observedAt};
  const services = [
    ['nginx', 'running', 'not-applicable'], ['fanout', 'running', 'verified'], ['admin', 'running', 'unverified'],
    ['diagnostics', 'running', 'verified'], ['config-socket', 'listening', 'not-applicable'],
    ['config-helper', 'standby', 'not-applicable'], ['recovery', 'standby', 'not-applicable'],
  ] as const;
  const base: Health = {
    state: 'healthy', phase: 'steady', sample, alerts: [],
    services: services.map(([id, lifecycle, version]) => ({id, lifecycle, version, evidence: sample})),
    checks: ['recovery-gate', 'original-snapshot', 'pending-install', 'pending-config']
      .map(id => ({id, result: 'PASS', evidence: sample})),
    disk: {totalBytes: 2 ** 30, availableBytes: 2 ** 29, pressureBytes: 2 ** 29, pressurePercent: 50, evidence: sample},
  };
  const makeAlert = (component: string, reasonCode: string, targetId: string, severity: HealthAlert['severity'] = 'error'): HealthAlert =>
    ({id: component + '.' + reasonCode, component, reasonCode, targetId, severity, evidence: sample});
  const stopped = makeAlert('nginx', 'service-unavailable', 'service-nginx');
  const mismatch = makeAlert('fanout', 'version-mismatch', 'service-fanout');
  const scenarios: { name: string; patch: Partial<Health>; detail?: Partial<Diagnostics>; business?: boolean; open?: boolean }[] = [
    {name: 'normal-idle', patch: {}},
    {name: 'normal-traffic', patch: {}, business: true},
    {name: 'normal-advanced', patch: {}, open: true},
    {name: 'nginx-unavailable', patch: {state: 'error', alerts: [stopped],
      services: base.services.map(item => item.id === 'nginx' ? {...item, lifecycle: 'stopped'} : item)}},
    {name: 'multiple-alerts', patch: {state: 'error', alerts: [stopped, mismatch]}, open: true},
    {name: 'expired-sample', patch: {state: 'error', sample: {...sample, ageMs: 62000, state: 'expired'},
      alerts: [makeAlert('diagnostics', 'sample-expired', 'diag-freshness')]}},
    {name: 'version-mismatch', patch: {state: 'error', alerts: [mismatch],
      services: base.services.map(item => item.id === 'fanout' ? {...item, version: 'mismatch'} : item)}, open: true},
    ...([75, 90] as const).map(pressurePercent => ({
      name: 'disk-' + pressurePercent,
      patch: {state: pressurePercent === 90 ? 'error' as const : 'warning' as const, alerts: [makeAlert(
        'cache', pressurePercent === 90 ? 'disk-critical' : 'disk-pressure', 'diag-cache', pressurePercent === 90 ? 'error' : 'warning')],
      disk: {totalBytes: 2 ** 30, pressureBytes: Math.round(2 ** 30 * pressurePercent / 100),
        availableBytes: Math.round(2 ** 30 * (100 - pressurePercent) / 100), pressurePercent, evidence: sample}},
    })),
    {name: 'management-fallback', patch: {state: 'warning',
      alerts: [makeAlert('management', 'management-partial', 'diag-management', 'warning')]}, open: true,
      detail: {management: {policy: 'fixed-lan', policyPreserved: true, requiresAuthorization: true,
        listeners: [
          {scope: 'lan', state: 'unavailable', reason: 'fixed-address-subnet-unverified', observedAt},
          {scope: 'loopback', state: 'available', reason: 'fallback', observedAt},
        ]}}},
    {name: 'nginx-dns-recovery', patch: {state: 'error', phase: 'recovering', alerts: [stopped],
      services: base.services.map(item => item.id === 'nginx' ? {...item, lifecycle: 'recovering'} : item)},
      detail: {recovery: {phase: 'waiting-dns', current: true, observedAt}}, open: true},
  ];
  let current = scenarios[0]!;
  let failedEndpoints: string[] = [];
  const pattern = url + '/api/v2/{diagnostics,traffic,status}';
  const handle: Parameters<Page['route']>[1] = route => {
    const endpoint = new URL(route.request().url()).pathname;
    if (failedEndpoints.some(name => endpoint.endsWith('/' + name))) {
      return route.fulfill({status: 503, json: {ok: false}});
    }
    if (endpoint.endsWith('/status')) {
      if (current.business) return route.fallback();
      return route.fulfill({json: {ok: true, status: {available: true, version: 2, state: 'healthy',
        uptimeSeconds: 600, groups: [], localClients: 0, activeHubs: 0, upstreamConnections: 0,
        acknowledgedClients: 0, savedUpstreamConnections: 0, reconnects: 0, slowDisconnects: 0, queueOverflows: 0}}});
    }
    if (endpoint.endsWith('/traffic')) return route.fulfill({json: {ok: true, traffic: current.business ? {
      state: 'healthy', nginxState: 'healthy', entries: 24, responseBytes: 68000, upstreamRequests: 6, hitResponseBytes: 53000,
      windowFrom: observedAt, windowThrough: observedAt, counts: {HIT: 18, MISS: 6},
      points: [{time: observedAt, entries: 24, upstreamRequests: 6}],
    } : {state: 'empty', nginxState: 'healthy', entries: 0}}});
    const diagnostics: Diagnostics = {
      schemaVersion: 2, serverTime: observedAt, generatedAt: observedAt, freshness: 'FRESH', architecture: 'amd64',
      installedVersion: 'v2.0.0-rc.4', installedCommit: 'a'.repeat(40), uptimeSeconds: 900, rendererConfigured: !!current.business,
      services: base.services.map(({id}) => ({id, state: 'PASS', active: 'active', observedAt})), checks: [],
      health: {...base, ...current.patch}, ...current.detail,
    };
    return route.fulfill({json: {ok: true, diagnostics}});
  };
  await page.route(pattern, handle);
  try {
    for (const scenario of scenarios) {
      current = scenario;
      await page.reload({waitUntil: 'domcontentloaded'});
      await whenText(page, '#header-build', 'v2.0.0-rc.4');
      const health = scenario.patch.state ?? 'healthy';
      await whenText(page, '#system-badge', health === 'error' ? '系统异常' : health === 'warning' ? '注意' : '系统正常');
      assert.equal(await page.locator('#advanced-diagnostics').getAttribute('open'), null);
      assert.equal(await page.locator('#core-health > div').count(), 3);
      assert.equal(await page.locator('#health-alarm').isVisible(), !!scenario.patch.alerts?.length);
      if (scenario.open) await page.locator('#advanced-diagnostics summary').click();
      if (scenario.name === 'normal-idle') {
        await whenText(page, '#cache-counts', '等待业务接入');
        assert.equal(await page.locator('#reconnects').textContent(), '0');
      }
      if (scenario.business) {
        await whenText(page, '#hit-rate', '75.0%');
        assert.equal(await page.locator('#upstream-trend').isVisible(), true);
        await whenText(page, '#local-clients', '29');
      }
      for (const [width, height] of sizes) {
        await page.setViewportSize({width, height});
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), scenario.name + ' overflow at ' + width);
        await page.screenshot({path: path.join(artifact, 'rc4-b-' + scenario.name + '-' + width + 'x' + height + '.png'),
          fullPage: width === 390 || scenario.open === true});
      }
      if (scenario.name === 'nginx-unavailable') {
        await page.locator('#show-diagnosis').focus();
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'service-nginx');
        await page.locator('#channel').fill('unsaved-health-fixture');
        await page.locator('#refresh').click();
        await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#refresh')?.disabled);
        assert.equal(await page.locator('#channel').inputValue(), 'unsaved-health-fixture');
        assert.notEqual(await page.locator('#advanced-diagnostics').getAttribute('open'), null);
      }
    }
    await page.setViewportSize({width: 1440, height: 900});
    const expired: Evidence = {
      state: 'expired', ageMs: 61000, observedAt: new Date(Date.parse(observedAt) - 61000).toISOString(),
    };
    for (const [pressure, evidence, expected, codes] of [
      [75, sample, '注意', ['disk-pressure']],
      [75, expired, '系统异常', ['sample-expired', 'disk-pressure']],
      [50, expired, '系统异常', ['sample-expired']],
      [90, expired, '系统异常', ['disk-critical', 'sample-expired']],
      [90, sample, '系统异常', ['disk-critical']],
      [50, sample, '系统正常', []],
    ] as const) {
      const alerts = codes.map(code => ({
        ...makeAlert('cache', code, 'diag-cache', code === 'disk-pressure' ? 'warning' : 'error'), evidence,
      }));
      const totalBytes = 800 * 2 ** 20;
      const pressureBytes = totalBytes * pressure / 100;
      current = {name: 'f01', patch: {
        alerts, state: expected === '系统异常' ? 'error' : expected === '注意' ? 'warning' : 'healthy',
        disk: {totalBytes, pressureBytes, availableBytes: totalBytes - pressureBytes, pressurePercent: pressure, evidence},
      }};
      await page.locator('#refresh').click();
      await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#refresh')?.disabled);
      assert.equal(await page.locator('#system-badge').textContent(), expected);
      assert.equal(await page.locator('#health-alarm').isVisible(), codes.length > 0);
      assert.deepEqual(await page.locator('#diag-alerts button').evaluateAll(items =>
        items.map(item => (item as HTMLElement).dataset.alertId)), codes.map(code => 'cache.' + code));
      assert.equal(await page.locator('#volume-meter').getAttribute('value'), evidence === expired ? null : String(pressure));
      assert.equal(await page.locator('#volume-percent').textContent(), (evidence === expired ? '上次 ' : '') + pressure.toFixed(1) + '%');
      assert.equal((await page.locator('#diag-volume').textContent() ?? '').includes('数据过期'), evidence === expired);
      if (pressure === 75 && evidence === expired) {
        await whenText(page, '#health-alarm-text', '缓存卷 · 数据过期 · 共 2 项');
        await page.locator('#show-diagnosis').click();
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'diag-cache');
        await whenText(page, '#diag-freshness', '采样正常');
        await whenText(page, '#diag-volume', '数据过期');
        await whenText(page, '#diag-alerts', '空间压力偏高 · 上次观测');
        await page.screenshot({path: path.join(artifact, 'rc4-b-f01-expired-pressure-1440x900.png'), fullPage: true});
      }
    }
    const maintenance: NonNullable<Diagnostics['maintenance']> = {
      observedAt, aptDailyTimer: 'active', aptUpgradeTimer: 'active', periodicUnattendedUpgrade: 'enabled',
      securityUpdates: 'enabled', serviceRestarts: 'automatic', automaticReboot: 'true',
      activity: 'active', rebootRequired: 'true',
    };
    current = {name: 'retained-errors', patch: {
      state: 'error', alerts: [{...stopped, evidence: expired}, {...mismatch, evidence: expired}],
      services: base.services.map(item => item.id === 'nginx' ? {...item, lifecycle: 'failed', evidence: expired} :
        item.id === 'fanout' ? {...item, version: 'mismatch', versionRetained: true, evidence: expired} : item),
    }, detail: {maintenance: {...maintenance, observedAt: new Date(Date.parse(observedAt) - 125001).toISOString()}}};
    await page.locator('#refresh').click();
    await whenText(page, '#system-badge', '系统异常');
    await whenText(page, '#diag-alerts', '服务不可用 · 上次观测');
    await whenText(page, '#health-fanout', '运行版本不一致');
    await whenText(page, '#health-fanout', '版本为保留证据');
    await whenText(page, '#maintenance-state', '数据过期 · 上次观测');
    assert.doesNotMatch(await page.locator('#maintenance-state').textContent() ?? '', /APT 正在运行/);

    // Poll while keyboard focus remains on an advanced service row.
    const fanout = page.locator('#service-fanout');
    await fanout.focus();
    current = scenarios[0]!;
    await page.evaluate(() => document.getElementById('refresh')?.click());
    await whenText(page, '#health-fanout', '运行中');
    assert.equal(await fanout.evaluate(el =>
      document.activeElement === el && el.textContent?.includes('运行版本已验证')), true);
    current = {name: 'retained-image', patch: {
      state: 'error', alerts: [{...mismatch, evidence: expired}],
      services: base.services.map(item => item.id === 'fanout' ? {...item, version: 'mismatch', versionRetained: true} : item),
    }};
    await page.evaluate(() => document.getElementById('refresh')?.click());
    await whenText(page, '#health-fanout', '运行版本不一致');
    await whenText(page, '#service-fanout', '版本为保留证据');
    assert.equal(await fanout.evaluate(el => document.activeElement === el), true);
    failedEndpoints = ['diagnostics'];
    await page.evaluate(() => document.getElementById('refresh')?.click());
    await whenText(page, '#diag-alerts', '诊断 API 不可用');
    assert.equal(await page.locator('#system-badge').textContent(), '系统异常');
    await whenText(page, '#diag-alerts', '运行版本不一致 · 上次观测');
    await whenText(page, '#service-fanout', '数据过期');
    assert.equal(await fanout.evaluate(el => document.activeElement === el), true);

    current = {name: 'partial-api', patch: {}, detail: {maintenance}};
    failedEndpoints = [];
    await page.locator('#refresh').click();
    await whenText(page, '#system-badge', '系统正常');
    await whenText(page, '#maintenance-state', 'APT 正在运行');
    for (const failures of [
      ['status'], ['traffic'], ['diagnostics'], ['status', 'traffic'], ['status', 'diagnostics'], ['traffic', 'diagnostics'],
    ]) {
      failedEndpoints = failures;
      await page.locator('#refresh').click();
      await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#refresh')?.disabled);
      assert.equal(await page.locator('#status-badge').getAttribute('data-tone'), failures.includes('status') ? 'error' : 'healthy');
      assert.equal(await page.locator('#traffic-state').getAttribute('data-tone'), failures.includes('traffic') ? 'error' : 'empty');
      assert.equal(await page.locator('#system-badge').textContent(), failures.includes('diagnostics') ? '注意' : '系统正常');
      assert.equal(await page.locator('#health-alarm').isVisible(), failures.includes('diagnostics'));
      if (failures.includes('diagnostics')) await whenText(page, '#diag-alerts', '诊断 API 不可用');
    }
    failedEndpoints = ['diagnostics', 'traffic', 'status'];
    await page.locator('#refresh').click();
    await whenText(page, '#diag-alerts', '管理 API 不可用');
    failedEndpoints = [];
    current = scenarios[0]!;
    await page.locator('#refresh').click();
    await whenText(page, '#system-badge', '系统正常');
    assert.equal(await page.locator('#health-alarm').isVisible(), false);
  } finally {
    await page.unroute(pattern, handle);
  }
}

async function fixtures(tmp: string) {
  const exe = path.join(tmp, process.platform === 'win32' ? 'browser.test.exe' : 'browser.test');
  await new Promise<void>((resolve, reject) => {
    const build = spawn('go', ['test', '-c', '-o', exe, './internal/admin'], { cwd: root, stdio: 'inherit' });
    build.on('error', reject);
    build.on('exit', code => code ? reject(new Error('Fixture build failed')) : resolve());
  });
  return launch(exe, ['-test.run=^TestBrowserFixture$'], {
    cwd: path.join(root, 'internal/admin'),
    env: { ...process.env, OVERSEAS_BROWSER_LISTEN: '127.0.0.1:0' },
  });
}

async function run() {
  await mkdir(artifact, { recursive: true });
  const tmp = await mkdtemp(path.join(tmpdir(), 'overseas-browser-'));
  let browser: Browser | undefined;
  let go: ReturnType<typeof launch> | undefined;
  let python: ReturnType<typeof launch> | undefined;
  try {
    go = await fixtures(tmp);
    const url = await go.ready;
    python = launch(process.env.OVERSEAS_PYTHON || 'python3', ['-B', path.join(__dirname, 'browser_v1.py')], { cwd: root });
    const baseline = await python.ready;
    browser = await chromium.launch({ args: ['--disable-logging'], ...(executable ? { executablePath: executable } : {}) });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const unexpected: string[] = [];
    await page.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.origin === url) return route.continue();
      unexpected.push(target.origin);
      return route.abort();
    });
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.goto(url + '/');
    await page.waitForURL(url + '/login');
    assert.equal((await page.request.get(url + '/api/v2/config')).status(), 401);
    await page.screenshot({ path: path.join(artifact, 'v2-login.png') });
    await login(page, url, oldPassword);
    await whenText(page, '#local-clients', '29');
    assert.equal(await page.locator('#advanced-diagnostics').evaluate((el: HTMLDetailsElement) => el.open), false);
    await page.locator('#advanced-diagnostics summary').click();
    assert.equal(await page.locator('main > .top').count(), 1);
    assert.equal(await page.locator('aside, nav').count(), 0);
    const observedAt = new Date(Date.now() - 5000).toISOString();
    let diagnostic: Diagnostics = {
      schemaVersion: 2, serverTime: new Date().toISOString(), generatedAt: observedAt,
      freshness: 'FRESH', ageMs: 5000, installedVersion: 'v2.0.0-rc.3', installedCommit: 'a'.repeat(40),
      architecture: 'amd64', uptimeSeconds: 42,
      cacheVolume: { filesystemBytes: 1000000, filesystemAvailableBytes: 500000 }, cacheAt: observedAt,
      checks: [{id: 'recovery-gate', state: 'PASS', observedAt}, {id: 'original-snapshot', state: 'UNVERIFIED', observedAt}],
      services: [
        {id: 'nginx', state: 'PASS', active: 'active', observedAt},
        {id: 'admin', state: 'WARN', active: 'active', executableIdentity: 'UNKNOWN', observedAt},
      ],
    };
    let offline = false;
    await page.route(url + '/api/v2/diagnostics', route => offline ? route.fulfill({
      status: 503, json: {ok: false},
    }) : route.fulfill({json: {ok: true, diagnostics: diagnostic}}));
    await page.evaluate(() => {
      const original = Date.now.bind(Date);
      Date.now = () => original() + 90000;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await whenText(page, '#diag-freshness', '已更新');
    await whenText(page, '#diag-snapshot', '尚未深度校验');
    await whenText(page, '#diag-services', '运行中 · 运行版本未验证');
    diagnostic = {...diagnostic, freshness: 'FAIL',
      checks: [{id: 'recovery-gate', state: 'FAIL', observedAt}],
      services: [
        {id: 'nginx', state: 'PASS', active: 'active', observedAt, sampleFailed: true},
        {id: 'admin', state: 'FAIL', active: 'active', executableIdentity: 'FAIL', runningMatchesDisk: false, observedAt},
      ],
    };
    await page.locator('#refresh').click();
    await whenText(page, '#diag-freshness', '检查失败');
    await whenText(page, '#diag-services', '运行版本不一致');
    await whenText(page, '#diag-services', '数据过期');
    offline = true;
    await page.locator('#refresh').click();
    await whenText(page, '#diag-freshness', '数据过期');
    await whenText(page, '#diag-build', 'v2.0.0-rc.3');
    offline = false;
    diagnostic = {...diagnostic, freshness: 'FRESH',
      checks: [
        {id: 'recovery-gate', state: 'PASS', observedAt}, {id: 'original-snapshot', state: 'PASS', observedAt},
        {id: 'pending-install', state: 'PASS', observedAt}, {id: 'pending-config', state: 'PASS', observedAt},
      ],
      services: [{id: 'nginx', state: 'PASS', active: 'active', observedAt}],
    };
    await page.locator('#refresh').click();
    await whenText(page, '#diag-snapshot', '完整性校验通过');
    await page.evaluate(() => {
      const original = Date.now.bind(Date);
      Date.now = () => original() - 180000;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await whenText(page, '#diag-freshness', '已更新');
    await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('#save')?.disabled === false);
    assert.equal((await page.request.post(url + '/api/v2/logout', {
      headers: { Origin: 'https://other.invalid' }, data: {},
    })).status(), 403);

    const before = await browser.newPage();
    await login(before, baseline, oldPassword);
    await whenText(before, 'body', 'arena-stage');
    for (const [width, height] of sizes) {
      for (const [version, target] of [['v1', before], ['v2', page]] as const) {
        await target.setViewportSize({ width, height });
        await target.screenshot({ path: path.join(artifact, version + '-' + width + 'x' + height + '.png') });
      }
      assert.ok((await page.locator('.top').boundingBox())!.height < 125, 'oversized toolbar');
      if (width === 390) await page.screenshot({path: path.join(artifact, 'v2-mobile-full.png'), fullPage: true});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'document overflows viewport at ' + width + 'x' + height);
    }
    await before.close();
    await verifyHealthConsole(page, url);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    const trigger = page.locator('#groups button').first();
    await trigger.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#inspector').isVisible(), true);
    await page.screenshot({ path: path.join(artifact, 'v2-inspector.png') });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#inspector').isVisible(), false);

    await page.locator('#source').fill('https://origin.example/render?channelId=new-stage&accountId=renderer&token=synthetic-browser-token');
    await page.locator('#discover').click();
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#channel')?.value === 'new-stage');
    assert.equal(await page.locator('#cdn').inputValue(), 'cdn.origin.example');
    await page.locator('#source').fill('https://origin.example/render?channelId=other-stage');
    assert.equal(await page.locator('#save').isDisabled(), true);
    await page.locator('#source').fill('https://origin.example/render?channelId=new-stage&accountId=renderer&token=synthetic-browser-token');
    await page.locator('#discover').click();
    await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('#save')?.disabled === false);
    await page.locator('#save').click();
    await whenText(page, '#diff', 'new-stage');
    assert.equal((await page.locator('#diff').textContent() ?? '').includes('synthetic-browser-token'), false);
    await page.locator('#confirm button[value=confirm]').click();
    await whenText(page, '#operation', 'Nginx 检查和重载完成');
    assert.match(await page.locator('#backup').inputValue(), /^admin-/);
    await page.locator('#configuration').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(artifact, 'v2-configuration.png') });

    await page.locator('#channel').fill('fail-config');
    await page.locator('#save').click();
    await page.locator('#confirm button[value=confirm]').click();
    await whenText(page, '#operation', '已恢复原配置');
    const live = await (await page.request.get(url + '/api/v2/config')).json();
    assert.equal(live.config.channelId, 'new-stage');

    for (const [mode, tone, value] of [
      ['loading', 'loading', '—'], ['empty', 'healthy', '0'],
      ['stale', 'stale', '—'], ['error', 'error', '—'],
    ] as const) {
      await page.request.post(url + '/__fixture/state?mode=' + mode, { timeout: 5000 });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(tone => document.querySelector<HTMLElement>('#status-badge')?.dataset.tone === tone, tone);
      assert.equal(await page.locator('#local-clients').textContent(), value);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.screenshot({ path: path.join(artifact, 'v2-' + mode + '.png') });
    }

    await page.locator('#password-open').click();
    await page.locator('#current-password').fill(oldPassword);
    await page.locator('#new-password').fill(newPassword);
    await page.locator('#password-form button[type=submit]').click();
    await page.waitForURL(url + '/login');
    await login(page, url, newPassword);
    await page.locator('#logout').click();
    await page.waitForURL(url + '/login');
    assert.equal((await page.request.get(url + '/api/v2/status')).status(), 401);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log('Browser assertions passed. Artifacts:', artifact);
  } finally {
    await browser?.close();
    go?.p.kill();
    python?.p.kill();
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
