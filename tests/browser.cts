import type { SpawnOptions } from 'node:child_process';
import type { Browser, Page } from '../web/node_modules/playwright-core';
import type { Diagnostics } from '../web/src/api.js';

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
    await page.setViewportSize({ width: 1440, height: 900 });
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
