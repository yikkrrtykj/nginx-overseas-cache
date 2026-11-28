'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { closeSync, constants, fstatSync, openSync, readSync, writeFileSync } = require('node:fs');
const { chromium } = require('../../web/node_modules/playwright-core');

const relay = 'http://10.84.72.1:23333';
const fixture = 'https://webcoder.atum.live/fixture-status';
const endpoint = relay.replace(/^http/, 'ws') + '/ws';
let phase = 'arguments';

function syncUnit(operation, unit) {
  assert.ok(['restart', 'stop', 'start'].includes(operation));
  assert.ok(['qual-origin.service', 'ws-fanout.service'].includes(unit));
  execFileSync('/usr/bin/systemctl', [operation, unit], { stdio: 'ignore', timeout: 15000 });
}

function record(output, report) {
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n', {flag: 'wx', mode: 0o600});
}

function simulate({ endpoint, token, channel, mode }) {
  const messages = [];
  const events = [];
  const view = document.querySelector('main');
  let active = true;
  let socket;
  let acknowledged = false;
  let lastProgress = performance.now();
  let joinCurrent;
  function connect() {
    if (!active) return;
    socket = new WebSocket(endpoint + '?token=' + token);
    let trx;
    joinCurrent = () => {
      if (socket.readyState !== WebSocket.OPEN) return;
      trx = crypto.randomUUID?.() ?? String(Math.random());
      acknowledged = false;
      lastProgress = performance.now();
      events.push({name: 'join', ms: lastProgress});
      socket.send(JSON.stringify({action: 'join', trxId: trx, data: {channelId: channel, rendererMode: mode}}));
    };
    socket.onopen = () => {
      events.push({name: 'connect', ms: performance.now()});
      joinCurrent();
    };
    socket.onmessage = event => {
      if (typeof event.data !== 'string') return;
      let frame;
      try { frame = JSON.parse(event.data); } catch { return; }
      if (frame.action === 'join_res' && frame.trxId === trx) {
        acknowledged = true;
        events.push({name: 'join_res', ms: performance.now()});
      }
      if (!acknowledged || !Number.isSafeInteger(frame.fixtureFrame)) return;
      lastProgress = performance.now();
      messages.push({epoch: frame.epoch, sequence: frame.fixtureFrame, channel: frame.channel, mode: frame.mode, ms: performance.now()});
      if (messages.length > 2048) messages.shift();
      view.textContent = 'Frame ' + frame.fixtureFrame;
      view.dataset.epoch = String(frame.epoch);
    };
    socket.onclose = () => {
      events.push({name: 'disconnect', ms: performance.now()});
      view.textContent = 'Disconnected';
      acknowledged = false;
      if (active) setTimeout(connect, 120);
    };
  }
  window.fixtureProbe = {
    events, messages,
    pause: () => { active = false; socket.close(); },
    resume: () => { active = true; connect(); },
  };
  connect();
  setInterval(() => {
    if (active && performance.now() - lastProgress > 1600) joinCurrent?.();
  }, 250);
}

async function visibleFrame(page, epoch = 0, count = 2) {
  await page.waitForFunction(({epoch, count}) =>
    window.fixtureProbe.messages.filter(row => row.epoch > epoch).length >= count &&
    document.querySelector('main').textContent.startsWith('Frame '), {epoch, count}, {timeout: 20000});
}

async function networkCount(wanted) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const body = execFileSync('/usr/bin/curl', ['-q', '--noproxy', '*', '--fail', '--silent',
      '--resolve', 'webcoder.atum.live:443:93.184.215.254', '--max-time', '2', '--max-filesize', '4096', fixture], {encoding: 'utf8', timeout: 2500});
    const result = JSON.parse(body);
    if (result.active === wanted && result.connections === wanted) return;
    if (attempt === 29 && Number.isSafeInteger(result.active) && Number.isSafeInteger(result.connections)) {
      console.error('Synthetic upstream count did not settle:', result.active, result.connections);
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('unexpected number of upstream connections');
}

async function interruptFixtureNetwork() {
  const command = '/usr/sbin/iptables';
  const active = [];
  const apply = (operation, rule) => execFileSync(command, [operation, ...rule], {stdio: 'ignore', timeout: 3000});
  try {
    for (const [address, port] of [['-s','--sport'], ['-d','--dport']]) {
      const rule = ['OUTPUT', '-o', 'lo', address, '93.184.215.254', '-p', 'tcp', port, '443',
        '-m', 'comment', '--comment', 'renderer-qualification', '-j', 'REJECT', '--reject-with', 'tcp-reset'];
      apply('-I', rule);
      active.push(rule);
    }
    await new Promise(resolve => setTimeout(resolve, 3800));
    const counters = execFileSync(command, ['-L', 'OUTPUT', '-v', '-n', '-x'], {encoding: 'utf8', timeout: 3000});
    const matched = counters.split('\n').filter(line => line.includes('/* renderer-qualification */'))
      .map(line => Number(line.trim().split(/\s+/)[0]));
    assert.ok(matched.some(packets => packets > 0), 'fixture interruption matched no packets');
  } finally {
    let cleanupError;
    for (const rule of active.reverse()) {
      try { apply('-D', rule); } catch (error) { cleanupError ??= error; }
    }
    if (cleanupError) throw cleanupError;
  }
}

async function synthetic(browser, output, faults) {
  assert.ok(process.getuid?.() === 0 && process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted');
  const supported = ['upstream', 'fanout', 'network', 'rejoin'];
  const scenarios = faults ? faults.split(',') : supported;
  assert.ok(new Set(scenarios).size === scenarios.length && scenarios.every(name => supported.includes(name)));
  phase = 'synthetic browser setup';
  const context = await browser.newContext();
  await context.route(relay + '/__renderer-fixture', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><meta charset=utf-8><title>Synthetic Renderer</title><main>Waiting</main>',
  }));
  const token = 'lab-browser-' + randomUUID().replaceAll('-', '');
  const configurations = [
    {channel: 'qualification', mode: 'onair'},
    {channel: 'qualification', mode: 'onair'},
    {channel: 'qualification-alt', mode: 'onair'},
    {channel: 'qualification', mode: 'preview'},
  ];
  const pages = await Promise.all(configurations.map(async config => {
    const page = await context.newPage();
    await page.goto(relay + '/__renderer-fixture');
    await page.evaluate(simulate, {endpoint, token, ...config});
    return page;
  }));
  phase = 'initial Chromium frames';
  await Promise.all(pages.map(page => visibleFrame(page)));
  phase = 'initial upstream sharing';
  await networkCount(3);
  const results = [];
  for (const scenario of scenarios) {
    phase = 'synthetic fault: ' + scenario;
    const before = await Promise.all(pages.map(page => page.evaluate(() => ({
      lastEpoch: window.fixtureProbe.messages.at(-1).epoch,
      at: performance.now(),
    }))));
    const start = performance.now();
    switch (scenario) {
    case 'upstream':
      syncUnit('restart', 'qual-origin.service');
      break;
    case 'fanout':
      syncUnit('restart', 'ws-fanout.service');
      break;
    case 'network':
      await interruptFixtureNetwork();
      break;
    case 'rejoin':
      await pages[0].evaluate(() => window.fixtureProbe.pause());
      await pages[0].waitForFunction(() => document.querySelector('main').textContent === 'Disconnected');
      await networkCount(3);
      await pages[0].evaluate(() => window.fixtureProbe.resume());
      break;
    }
    const newEpochRequired = scenario !== 'rejoin';
    const durations = await Promise.all(pages.map(async (page, i) => {
      await page.waitForFunction(({at, epoch}) =>
        window.fixtureProbe.messages.some(row => row.ms >= at && row.epoch >= epoch) &&
        document.querySelector('main').textContent.startsWith('Frame '),
      {at: before[i].at + (scenario === 'rejoin' && i === 0 ? 20 : 0), epoch: before[i].lastEpoch + Number(newEpochRequired)}, {timeout: 20000});
      return Math.round(await page.evaluate(() => performance.now()) - before[i].at);
    }));
    await networkCount(3);
    results.push({scenario, renderedMS: durations, verifiedMS: Math.round(performance.now() - start), upstreamConnections: 3});
  }
  phase = 'synthetic channel and generation isolation';
  const clients = await Promise.all(pages.map(async (page, i) => {
    const check = await page.evaluate(() => ({messages: window.fixtureProbe.messages, events: window.fixtureProbe.events}));
    let epoch = 0;
    const first = check.messages[0];
    assert.ok(first && check.events.some(event => event.name === 'join_res' && event.ms <= first.ms));
    for (const frame of check.messages) {
      assert.equal(frame.channel, configurations[i].channel);
      assert.equal(frame.mode, configurations[i].mode);
      assert.ok(frame.epoch >= epoch, 'previous upstream generation resumed after newer data');
      epoch = frame.epoch;
    }
    return {connects: check.events.filter(e => e.name === 'connect').length,
      disconnects: check.events.filter(e => e.name === 'disconnect').length,
      acknowledgements: check.events.filter(e => e.name === 'join_res').length,
      firstFrameMS: Math.round(first.ms - check.events[0].ms),
      events: check.events.slice(0, 128).map(event => ({event: event.name, ms: Math.round(event.ms)}))};
  }));
  await context.close();
  record(output, {schemaVersion: 1, evidence: 'SIMULATED_RENDERER_CHROMIUM', engine: browser.version(),
    upstreamConnections: 3, clients, results, slowClientEvidence: 'separate protocol fixture'});
}


function storageState(path) {
  if (!path) return undefined;
  assert.ok(Number.isInteger(constants.O_NOFOLLOW) && process.getuid);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    const max = 4 * 1024 * 1024;
    assert.ok(info.isFile() && info.uid === process.getuid() && (info.mode & 0o077) === 0 && info.size <= max);
    const buf = Buffer.alloc(max + 1);
    let bytes = 0;
    while (bytes < buf.length) {
      const got = readSync(fd, buf, bytes, buf.length - bytes, null);
      if (got === 0) break;
      bytes += got;
    }
    assert.equal(bytes, info.size);
    return JSON.parse(buf.subarray(0, bytes).toString('utf8'));
  } finally {
    closeSync(fd);
  }
}

async function real(browser, output) {
  const href = new URL(process.env.RENDERER_TEST_URL);
  const selector = process.env.RENDERER_TEST_SURFACE;
  const socket = new URL(process.env.RENDERER_TEST_WS_ENDPOINT);
  assert.ok(href.protocol === 'https:' && !href.username && !href.password && selector);
  assert.ok(socket.protocol === 'wss:' && !socket.username && !socket.password && !socket.search && !socket.hash);
  const allowed = new Set([href.origin]);
  for (const origin of (process.env.RENDERER_TEST_HTTPS_ORIGINS ?? '').split(',').filter(Boolean)) {
    const url = new URL(origin);
    assert.ok(url.origin === origin && url.protocol === 'https:');
    allowed.add(origin);
  }
  const allowedSocket = url => {
    const target = new URL(url);
    return target.origin === socket.origin && target.pathname === socket.pathname;
  };
  const context = await browser.newContext({
    storageState: storageState(process.env.RENDERER_TEST_STORAGE_STATE),
    acceptDownloads: false, permissions: [], serviceWorkers: 'block',
  });
  await context.route('**/*', async route => {
    const next = new URL(route.request().url());
    if (!allowed.has(next.origin)) {
      await route.abort('blockedbyclient');
      return;
    }
    // Chromium automatically follows redirects after route.continue().
    // Fetch exactly one hop and reject redirects before the browser sees them.
    const response = await route.fetch({maxRedirects: 0, timeout: 15000}).catch(() => null);
    if (!response) {
      await route.abort('failed');
      return;
    }
    try {
      if (response.status() >= 300 && response.status() <= 399 && response.headers().location) {
        await route.abort('blockedbyclient');
      } else {
        await route.fulfill({response});
      }
    } finally {
      await response.dispose();
    }
  });
  await context.routeWebSocket(/.*/, route => {
    if (allowedSocket(route.url())) route.connectToServer();
    else route.close({code: 1008, reason: 'outside authorized scope'});
  });

  const page = await context.newPage();
  const start = performance.now();
  const events = [];
  const maxEvents = 512;
  function mark(event) {
    if (events.length >= maxEvents) return;
    events.push({event, ms: Math.round(performance.now() - start)});
  }
  let currentSocket = 0;
  page.on('websocket', ws => {
    if (!allowedSocket(ws.url())) return;
    const id = ++currentSocket;
    mark('websocketObserved');
    ws.on('close', () => { if (id === currentSocket) mark('disconnect'); });
    let joined = false;
    let firstFrame = false;
    for (const [stream, action] of [['framesent','join'], ['framereceived','join_res']]) {
      ws.on(stream, event => {
        if (id !== currentSocket) return;
        let value;
        if (typeof event.payload === 'string' && event.payload.length <= 16384) {
          try { value = JSON.parse(event.payload).action; } catch { /* other frame */ }
        }
        if (value === action) {
          mark(action);
          if (action === 'join') { joined = false; firstFrame = false; }
          if (action === 'join_res') joined = true;
        } else if (stream === 'framereceived' && joined && !firstFrame) {
          firstFrame = true;
          mark('firstFrameAfterJoin');
        }
      });
    }
  });
  const seconds = Number(process.env.RENDERER_TEST_OBSERVE_SECONDS ?? 60);
  assert.ok(Number.isInteger(seconds) && seconds >= 15 && seconds <= 300);
  await page.goto(href.toString(), {waitUntil: 'domcontentloaded', timeout: 30000});
  const surface = page.locator(selector);
  await surface.waitFor({state: 'visible', timeout: 20000});
  mark('surfaceVisible');
  console.log('Observation armed. Use the approved fault operator and watch the live surface.');
  const end = performance.now() + seconds * 1000;
  let previous;
  let lastUpdate = -Infinity;
  while (performance.now() < end) {
    try {
      const buffer = await surface.screenshot({timeout: 1800, animations: 'disabled'});
      const fingerprint = createHash('sha256').update(buffer).digest('hex');
      if (previous && fingerprint !== previous && performance.now() - lastUpdate >= 1000) {
        mark('surfaceChanged');
        lastUpdate = performance.now();
      }
      previous = fingerprint;
    } catch { /* transient missing surface during reconnect */ }
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  const disconnectIndex = events.findIndex(entry => entry.event === 'disconnect');
  const postFault = disconnectIndex >= 0 ? events.slice(disconnectIndex + 1) : [];
  const frame = postFault.find(entry => entry.event === 'firstFrameAfterJoin');
  const pictured = frame && postFault.some(entry => entry.event === 'surfaceChanged' && entry.ms >= frame.ms);
  await context.close();
  record(output, {schemaVersion: 1, evidence: 'AUTHORIZED_REAL_RENDERER_OBSERVATION', engine: browser.version(),
    events, candidatePictureRecoveryObserved: Boolean(pictured),
    recoveryAcceptance: 'operator must verify correct content, synchronization and OBS/CEF separately'});
}

async function main() {
  const [mode, output, option] = process.argv.slice(2);
  assert.ok(output && ((mode === 'synthetic' && process.argv.length <= 5) ||
    (mode === 'real' && option === '--authorized-real' && process.argv.length === 5)));
  phase = 'launch Chromium';
  const browser = await chromium.launch({executablePath: process.env.QUAL_BROWSER_EXECUTABLE || undefined});
  try {
    if (mode === 'synthetic') await synthetic(browser, output, option);
    else {
      phase = 'authorized real observation';
      await real(browser, output);
    }
  } finally {
    await browser.close();
  }
}
main().catch(error => {
  const kind = ['Error', 'AssertionError', 'TimeoutError', 'TypeError', 'SyntaxError', 'ReferenceError'].includes(error?.name) ? error.name : 'Error';
  console.error('Renderer acceptance failed during ' + phase + ' (' + kind + '). Inspect the isolated service state locally.');
  process.exitCode = 1;
});
