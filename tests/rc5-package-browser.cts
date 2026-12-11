import type { SpawnOptions } from 'node:child_process';
import type { Browser, Page } from '../web/node_modules/playwright-core';
import type { Diagnostics, Evidence, Group, Health, HealthAlert, Status } from '../web/src/api.js';

const assert: typeof import('node:assert/strict') = require('node:assert/strict');
const { spawn } = require('node:child_process') as typeof import('node:child_process');
const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises') as typeof import('node:fs/promises');
const { tmpdir } = require('node:os') as typeof import('node:os');
const path = require('node:path') as typeof import('node:path');
const { chromium } = require('../web/node_modules/playwright-core') as typeof import('../web/node_modules/playwright-core');

const root = path.resolve(__dirname, '..');
const artifact = path.resolve(process.env.OVERSEAS_SCREENSHOTS || path.join(root, 'artifacts', 'browser'));
const executable = process.env.OVERSEAS_BROWSER_EXECUTABLE;
const sizes = [[1920, 1080], [1600, 900], [1440, 900], [1366, 768], [1280, 720], [1024, 768], [768, 1024], [390, 844]] as const;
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

const businessStatus = {
  available: true, version: 2, state: 'healthy', message: 'Synthesized qualification business',
  uptimeSeconds: 600, groups: [{
    origin: 'origin.example', channel: 'qualification', mode: 'onair', tokenId: '0123456789ab',
    upstreamConnected: true, upstreamReady: true, localClients: 29, acknowledgedClients: 28,
    generation: 1, connectedSeconds: 30, queuedMessages: 0, reconnects: 0,
  }],
  localClients: 29, activeHubs: 1, upstreamConnections: 1, acknowledgedClients: 28, savedUpstreamConnections: 28,
  reconnects: 0, slowDisconnects: 0, queueOverflows: 0,
};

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

async function navigate(page: Page, id: string) {
  await page.locator('.main-nav a[href="#' + id + '"]').click();
  await page.locator('#' + id + ' h1').waitFor({state: 'visible'});
  assert.equal(await page.locator('.main-nav [aria-current=page]').getAttribute('href'), '#' + id);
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
    {name: 'renderer-unconfigured', patch: {}, detail: {rendererConfigured: false}},
    {name: 'fanout-unavailable', patch: {state: 'error', alerts: [makeAlert('fanout', 'service-unavailable', 'service-fanout')],
      services: base.services.map(item => item.id === 'fanout' ? {...item, lifecycle: 'stopped'} : item)}, open: true},
    {name: 'maintenance-risk', patch: {}, open: true, detail: {maintenance: {
      observedAt, aptDailyTimer: 'active', aptUpgradeTimer: 'active', periodicUnattendedUpgrade: 'enabled',
      securityUpdates: 'enabled', serviceRestarts: 'automatic', automaticReboot: 'true', activity: 'active', rebootRequired: 'true',
    }}},
    {name: 'normal-traffic', patch: {}, business: true},
    {name: 'full-diagnostics', patch: {disk: {...base.disk!, usedBytes: 470 * 2 ** 20, reservedBytes: 42 * 2 ** 20}},
      open: true, detail: {
        recovery: {phase: 'recovered', current: true, observedAt},
        management: {policy: 'pinned', policyPreserved: true, requiresAuthorization: false, listeners: [
          {scope: 'lan', state: 'available', reason: 'fixed-lan', observedAt},
          {scope: 'loopback', state: 'available', reason: 'loopback', observedAt},
        ]},
        maintenance: {observedAt, aptDailyTimer: 'active', aptUpgradeTimer: 'active', periodicUnattendedUpgrade: 'enabled',
          securityUpdates: 'enabled', serviceRestarts: 'list-only', automaticReboot: 'false', activity: 'idle', rebootRequired: 'false'},
        services: base.services.map(({id}) => ({id, state: 'PASS', active: 'active', observedAt,
          ...(id === 'fanout' ? {automaticRestarts: 3} : {})})),
      }},
    {name: 'nginx-unavailable', patch: {state: 'error', alerts: [stopped],
      services: base.services.map(item => item.id === 'nginx' ? {...item, lifecycle: 'stopped'} : item)}},
    {name: 'multiple-alerts', patch: {state: 'error', alerts: [stopped, mismatch],
      services: base.services.map(item => item.id === 'nginx' ? {...item, lifecycle: 'stopped'} :
        item.id === 'fanout' ? {...item, version: 'mismatch'} : item)}, open: true},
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
      if (current.business) return route.fulfill({json: {ok: true, status: {...businessStatus, generatedAt: observedAt}}});
      return route.fulfill({json: {ok: true, status: {available: true, version: 2, state: 'healthy',
        uptimeSeconds: 600, groups: [], localClients: 0, activeHubs: 0, upstreamConnections: 0,
        acknowledgedClients: 0, savedUpstreamConnections: 0, reconnects: 0, slowDisconnects: 0, queueOverflows: 0}}});
    }
    if (endpoint.endsWith('/traffic')) return route.fulfill({json: {ok: true, traffic: current.business ? {
      state: 'healthy', nginxState: 'healthy', entries: 24, responseBytes: 68000, upstreamRequests: 6, hitResponseBytes: 53000,
      windowFrom: new Date(Date.parse(observedAt) - 1500000).toISOString(), windowThrough: observedAt,
      observedAt, errors: 0, sampleBounded: true, counts: {HIT: 18, MISS: 6},
      points: Array.from({length: 6}, (_, i) => ({time: new Date(Date.parse(observedAt) - (5 - i) * 300000).toISOString(), entries: i * 2 - (i === 0 ? 0 : 2), upstreamRequests: i > 2 ? i - 2 : 0})),
    } : {state: 'empty', nginxState: 'healthy', entries: 0}}});
    const diagnostics: Diagnostics = {
      schemaVersion: 2, serverTime: observedAt, generatedAt: observedAt, freshness: 'FRESH', architecture: 'amd64',
      installedVersion: 'v2.0.0-rc.5', installedCommit: '2d04265bae20d3e63e4034e605d77753775caddf', uptimeSeconds: 900, rendererConfigured: true,
      services: base.services.map(({id}) => ({id, state: 'PASS', active: 'active', observedAt})), checks: [],
      health: {...base, ...current.patch}, ...current.detail,
    };
    return route.fulfill({json: {ok: true, diagnostics}});
  };
  await page.route(pattern, handle);
  try {
    for (const scenario of scenarios) {
      current = scenario;
      await page.goto(url + '/#overview');
      await page.reload({waitUntil: 'domcontentloaded'});
      await whenText(page, '#diag-build', 'v2.0.0-rc.5');
      const health = scenario.patch.state ?? 'healthy';
      await whenText(page, '#system-badge', health === 'error' ? '系统异常' : health === 'warning' ? '注意' : '系统正常');
      assert.equal(await page.locator('#core-health > div').count(), 3);
      assert.equal(await page.locator('#health-alarm').isVisible(), !!scenario.patch.alerts?.length);
      if (scenario.open) await navigate(page, 'diagnostics');
      if (scenario.name === 'renderer-unconfigured') {
        await whenText(page, '#cache-counts', '尚未配置');
        assert.equal(await page.locator('#overview a[href="#configuration"]').count() > 0, true);
      }
      if (scenario.name === 'normal-idle') {
        await whenText(page, '#cache-counts', '采样窗内暂无请求');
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
        await page.screenshot({path: path.join(artifact, 'r3-' + scenario.name + '-' + width + 'x' + height + '.png'),
          fullPage: width === 390 || scenario.open === true});
      }
      if (scenario.name === 'nginx-unavailable') {
        await page.locator('#show-diagnosis').focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.activeElement?.id === 'service-nginx');
        await navigate(page, 'configuration');
        await page.locator('#channel').fill('unsaved-health-fixture');
        await page.locator('#refresh').click();
        await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#refresh')?.disabled);
        assert.equal(await page.locator('#channel').inputValue(), 'unsaved-health-fixture');
        assert.ok(await page.locator('#configuration h1').isVisible());
      }
    }
    await page.setViewportSize({width: 1440, height: 900});
    await navigate(page, 'overview');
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
        await page.waitForFunction(() => document.activeElement?.id === 'diag-cache');
        await whenText(page, '#diag-freshness', '采样正常');
        await whenText(page, '#diag-volume', '数据过期');
        await whenText(page, '#diag-alerts', '空间压力偏高 · 上次观测');
        await page.screenshot({path: path.join(artifact, 'r3-expired-pressure-1440x900.png'), fullPage: true});
        await navigate(page, 'overview');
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
    await navigate(page, 'diagnostics');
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
    await navigate(page, 'overview');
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
    await page.screenshot({path: path.join(artifact, 'r3-api-unavailable-1440x900.png'), fullPage: true});
    failedEndpoints = [];
    current = scenarios[0]!;
    await page.locator('#refresh').click();
    await whenText(page, '#system-badge', '系统正常');
    assert.equal(await page.locator('#health-alarm').isVisible(), false);
  } finally {
    await page.unroute(pattern, handle);
  }
}

async function verifyContrast(page: Page, theme: string) {
  const ratios = await page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const luminance = (token: string) => {
      const hex = css.getPropertyValue(token).trim().slice(1);
      const normalized = hex.length === 3 ? Array.from(hex, value => value + value).join('') : hex;
      const [r, g, b] = [0, 2, 4].map(i => {
        const v = parseInt(normalized.slice(i, i + 2), 16) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return .2126 * r! + .7152 * g! + .0722 * b!;
    };
    const pairs = [
      ['--text', '--bg', 4.5], ['--text', '--panel', 4.5], ['--muted', '--panel', 4.5],
      ['--muted', '--bg', 4.5], ['--faint', '--panel', 4.5], ['--primary-ink', '--primary', 4.5],
      ['--good', '--good-surface', 4.5], ['--warn', '--warn-surface', 4.5], ['--bad', '--bad-surface', 4.5],
      ['--input', '--field', 3], ['--focus', '--panel', 3], ['--chart', '--panel', 3],
    ] as const;
    return pairs.map(([a, b, minimum]) => {
      const first = luminance(a) + .05, second = luminance(b) + .05;
      return {a, b, minimum, ratio: Math.max(first, second) / Math.min(first, second)};
    });
  });
  for (const pair of ratios) assert.ok(pair.ratio >= pair.minimum, theme + ' contrast ' + JSON.stringify(pair));
  await writeFile(path.join(artifact, 'contrast-' + theme + '.json'), JSON.stringify(ratios, null, 2));
}

async function verifyLayouts(page: Page, url: string) {
  assert.deepEqual(await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map(el => el.id);
    return ids.filter((id, i) => ids.indexOf(id) !== i);
  }), []);
  const pages = ['overview', 'configuration', 'connections', 'diagnostics'];
  const selected = new Set([1920, 1440, 1366, 390]);
  for (const theme of ['dark', 'light']) {
    await page.locator('#preferences summary').click();
    await page.locator('#theme').selectOption(theme);
    await page.locator('#preferences summary').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
    await verifyContrast(page, theme);
    for (const [width, height] of sizes) {
      await page.setViewportSize({width, height});
      for (const id of pages) {
        await navigate(page, id);
        assert.equal(await page.locator('[data-page]:visible').count(), 1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), theme + ' / ' + id + ' / ' + width);
        if (selected.has(width)) await page.screenshot({
          path: path.join(artifact, ['product', id, theme, width + 'x' + height].join('-') + '.png'),
          fullPage: width === 390 || id === 'diagnostics',
        });
      }
    }
  }
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  assert.ok(await page.locator('#diagnostics h1').isVisible());
  await page.locator('#preferences summary').click();
  await page.locator('#theme').selectOption('system');
  await page.locator('#preferences summary').click();
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({colorScheme});
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, colorScheme);
  }
  await page.locator('#preferences summary').click();
  await page.locator('#theme').selectOption('dark');
  await page.locator('#preferences summary').click();
  await page.goto(url + '/');
  await page.keyboard.press('Tab');
  assert.ok(await page.locator('.skip').evaluate(el => document.activeElement === el));
  await page.keyboard.press('Enter');
  assert.ok(await page.locator('#main').evaluate(el => document.activeElement === el));
  await page.goto(url + '/#traffic');
  assert.ok(await page.locator('#overview h1').isVisible());
  await page.goto(url + '/#advanced-diagnostics');
  assert.ok(await page.locator('#diagnostics h1').isVisible());
  await navigate(page, 'configuration');
  await page.goBack();
  assert.ok(await page.locator('#diagnostics h1').isVisible());
  await page.goForward();
  assert.ok(await page.locator('#configuration h1').isVisible());
  await page.setViewportSize({width: 720, height: 450});
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setPageScaleFactor', {pageScaleFactor: 2});
  await page.waitForFunction(() => visualViewport?.scale === 2);
  await session.send('Emulation.setPageScaleFactor', {pageScaleFactor: 1});
  await session.detach();
  for (const id of pages) {
    await navigate(page, id);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '200% equivalent reflow / ' + id);
  }
  await page.setViewportSize({width: 1440, height: 900});
  await navigate(page, 'overview');
}

async function verifyPeriodicUpdates(page: Page, url: string) {
  await navigate(page, 'connections');
  const base: Status = (await (await page.request.get(url + '/api/v2/status')).json()).status;
  const channel = 'same-stage-' + 'long-identifier-'.repeat(12);
  const origin = '<em>origin.example</em>';
  const makeGroup = (tokenId: string, changes: Partial<Group> = {}): Group => ({
    origin, channel, mode: 'onair', tokenId, upstreamConnected: true, upstreamReady: true,
    localClients: 32, acknowledgedClients: 32, queuedMessages: 0, ...changes,
  });
  const endpoint = url + '/api/v2/status';
  let stalled = false;
  let calls = 0;
  let active = 0;
  let peak = 0;
  const routeHandler: Parameters<Page['route']>[1] = async route => {
    calls++;
    active++;
    peak = Math.max(peak, active);
    try {
      if (stalled) return await route.fulfill({status: 503, json: {ok: false, message: '<em>status unavailable</em>'}});
      const first = makeGroup('0123456789ab', {queuedMessages: calls, upstreamReady: calls === 1, acknowledgedClients: calls === 1 ? 32 : 0});
      const second = makeGroup('ffabcdef0123');
      await route.fulfill({json: {ok: true, status: {...base, available: true, version: 2, generatedAt: new Date().toISOString(),
        localClients: 64, acknowledgedClients: calls === 1 ? 64 : 32, activeHubs: 2, upstreamConnections: 2,
        savedUpstreamConnections: 62, groups: [first, second], state: calls === 1 ? 'healthy' : 'degraded',
        quality: {link: calls === 1 ? 'healthy' : 'degraded', recentGrowth: [],
          ...(calls > 1 ? {alertCode: 'upstream-degraded'} : {})}},
      }});
    } finally { active--; }
  };
  await page.route(endpoint, routeHandler);
  try {
    await page.setViewportSize({width: 390, height: 844});
    const search = page.locator('#group-search');
    await search.fill('same-stage');
    await whenText(page, '#connections-description', '2 / 2');
    assert.equal(await page.locator('#groups tr').count(), 2);
    assert.equal(await page.locator('#groups em').count(), 0);
    assert.equal(await page.locator('#groups button').first().textContent(), origin);
    const table = page.locator('#groups').locator('xpath=ancestor::table/..');
    await table.evaluate(el => { el.scrollLeft = 130; });
    const scroll = await table.evaluate(el => el.scrollLeft);
    assert.ok(scroll > 0);
    const firstPoll = calls;
    await whenText(page, '#groups', '应用握手未完成');
    assert.ok(calls > firstPoll);
    assert.equal(await search.evaluate(el => document.activeElement === el && (el as HTMLInputElement).value === 'same-stage'), true);
    assert.equal(await table.evaluate(el => el.scrollLeft), scroll);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('#groups button').first().click();
    const details = page.locator('#inspector');
    await details.waitFor({state: 'visible'});
    await whenText(page, '#inspector', '0123456789ab');
    const initial = await details.textContent();
    const dialogControl = details.locator('button').first();
    await dialogControl.focus();
    stalled = true;
    await whenText(page, '#groups', '<em>status unavailable</em>');
    assert.equal(await page.locator('#groups em').count(), 0);
    assert.equal(await details.textContent(), initial);
    assert.ok(await details.isVisible());
    assert.ok(await dialogControl.evaluate(el => el === document.activeElement));
    stalled = false;
    await whenText(page, '#connections-description', '2 / 2');
    await page.keyboard.press('Escape');
    await details.waitFor({state: 'hidden'});
    assert.equal(await search.inputValue(), 'same-stage');
    await page.locator('#group-filter').selectOption('pending');
    await whenText(page, '#connections-description', '1 / 2');
    await navigate(page, 'overview');
    await whenText(page, '#local-clients', '64');
    await whenText(page, '#acknowledged', '32');
    await page.screenshot({path: path.join(artifact, 'r3-64-clients-handshake-warning-390x844.png'), fullPage: true});
    await page.setViewportSize({width: 1440, height: 900});
    await page.screenshot({path: path.join(artifact, 'r3-64-clients-handshake-warning-1440x900.png'), fullPage: true});
    await navigate(page, 'configuration');
    const draft = page.locator('#channel');
    await draft.fill('keep-this-edit-on-poll');
    const before = calls;
    await page.waitForFunction(([key, hash]) => location.hash === hash && document.activeElement?.id === key, ['channel','#configuration']);
    await new Promise(resolve => setTimeout(resolve, 3200));
    assert.ok(calls > before);
    assert.equal(await draft.evaluate(el => document.activeElement === el && (el as HTMLInputElement).value === 'keep-this-edit-on-poll'), true);
    assert.equal(peak, 1);
  } finally {
    await page.unroute(endpoint, routeHandler);
  }
}

async function capturePackage() {
  const url = 'http://127.0.0.1:23000';
  await mkdir(artifact, {recursive: true});
  const browser = await chromium.launch({args: ['--disable-logging']});
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    let failures: string[] = [];
    page.on('pageerror', error => failures.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
    await page.route(url + '/api/v2/config', route => route.fulfill({json: {ok: true, config: {
      originHost: 'origin.example', cdnHost: 'cdn.example', channelId: 'qualification', accountId: 'synthetic', tokenPresent: true,
    }}}));
    await page.route(url + '/api/v2/diagnostics', route => {
      const observedAt = new Date().toISOString();
      return route.fulfill({json: {ok: true, diagnostics: {
        schemaVersion: 2, serverTime: observedAt, generatedAt: observedAt, freshness: 'FRESH',
        architecture: 'amd64', installedVersion: 'v2.0.0-rc.5',
        installedCommit: '2d04265bae20d3e63e4034e605d77753775caddf',
        rendererConfigured: true, services: [], checks: [],
      }}});
    });
    const statusRoute = (route: import('../web/node_modules/playwright-core').Route) => route.fulfill({
      json: {ok: true, status: {...businessStatus, generatedAt: new Date().toISOString()}},
    });
    await page.route(url + '/api/v2/status', statusRoute);
    await page.goto(url + '/login');
    await page.screenshot({path: path.join(artifact, 'rc5-login-1440x900.png')});
    await login(page, url, oldPassword);
    await whenText(page, '#local-clients', '29');
    await verifyLayouts(page, url);
    await page.unroute(url + '/api/v2/status', statusRoute);
    await verifyHealthConsole(page, url);
    await verifyPeriodicUpdates(page, url);
    assert.deepEqual(failures, []);
    await writeFile(path.join(artifact, 'visual-qualification.txt'),
      'PASS Chromium against the packaged rc.5 Admin executable. Business and fault-state API inputs are synthetic. Authentication and UI resources are from the actual Admin executable.\n');
  } finally {
    await browser.close();
  }
}

capturePackage().catch(error => {console.error(error); process.exitCode = 1;});
