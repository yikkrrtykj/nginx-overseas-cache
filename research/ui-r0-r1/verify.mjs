import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { qualifyNative } from "./native/qualify.mjs";

const { chromium } = await import(process.env.UI_PLAYWRIGHT_IMPORT || "playwright");
const origin = "http://127.0.0.1:4398";
const base = process.env.UI_PREVIEW_URL ?? origin;
const nativePath = process.env.UI_OWNER_PACKAGE ? "/owner-native/native/" : "/native/";
const server = process.env.UI_PREVIEW_URL ? null : spawn(process.execPath, [
  "node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "4398", "--strictPort",
], { stdio: "inherit", windowsHide: true });
let browser;
const output = process.env.UI_EVIDENCE_DIR ?? "dist/evidence";
const report = { browser: "", platform: process.platform, results: {} };
const layouts = [[1920,1080], [1440,900], [1280,720], [390,844]];

try {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await fetch(base + nativePath).then(response => response.ok).catch(() => false)) break;
    if (attempt === 49) throw new Error("Preview did not answer on loopback");
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  await mkdir(output, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.UI_CHROME, headless: true });
  report.browser = browser.version();
  for (const stack of (process.env.UI_STACKS ?? "native,react").split(",")) {
    const checks = [];
    const badRequests = [];
    const pageErrors = [];
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === new URL(base).origin && !url.pathname.startsWith("/api/")) return route.continue();
      badRequests.push(url.origin + url.pathname);
      return route.abort();
    });
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error") pageErrors.push(message.text()); });

    const bundles = new Map();
    const pending = [];
    const handleBundle = response => {
      const type = response.request().resourceType();
      if (!["script", "stylesheet"].includes(type) || !response.ok()) return;
      pending.push(response.body().then(bytes => bundles.set(new URL(response.url()).pathname,
        { type, bytes: bytes.byteLength, gzip: gzipSync(bytes).byteLength })));
    };
    page.on("response", handleBundle);
    if (stack === "native") {
      await page.clock.install({ time: new Date("2026-12-04T12:00:00Z") });
      await page.clock.pauseAt(new Date("2026-12-04T12:00:01Z"));
    }
    await page.goto(base + (stack === "native" ? nativePath : "/react/"), { waitUntil: "networkidle" });
    await page.locator("h1").waitFor();
    await Promise.all(pending);
    page.off("response", handleBundle);
    const primary = page.getByRole("navigation", { name: "主导航" });
    const scenario = page.getByRole("combobox", { name: "演示场景" });
    async function shot(name, fullPage = false) {
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.screenshot({ path: output + "/" + stack + "-" + name + ".png", animations: "disabled", fullPage });
    }
    if (stack === "native") {
      const qualification = await qualifyNative(page, shot, base);
      assert.deepEqual(badRequests, [], "Native made a non-fixture request");
      assert.deepEqual(pageErrors, [], "Native logged a browser error");
      qualification.checks.push("no API or external requests, no browser errors");
      report.results[stack] = { ...qualification, assets: Object.fromEntries(bundles) };
      await page.close();
      continue;
    }
    for (const [width, height] of layouts) {
      await page.setViewportSize({ width, height });
      const actual = await page.evaluate(() => ({
        root: document.documentElement.scrollWidth, viewport: innerWidth,
        header: document.querySelector("h1").getBoundingClientRect().width,
      }));
      assert.ok(actual.root <= actual.viewport, stack + " overflow at " + width);
      assert.ok(actual.header > 45, stack + " unusable page heading");
      await shot("overview-" + width);
      checks.push("overview " + width + "x" + height);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: "查看连接", exact: true }).click();
    await page.getByRole("heading", { name: "共享连接", exact: true, level: 1 }).waitFor();
    const filter = page.getByRole("combobox", { name: "筛选上游状态" });
    const search = page.getByRole("searchbox", { name: "搜索共享组" });
    await filter.selectOption("reconnecting");
    assert.equal(await page.locator("tbody tr").count(), 1);
    assert.equal(await page.getByRole("button", { name: "main-stage" }).count(), 1);
    await search.fill("missing");
    await page.getByText("没有匹配的共享组", { exact: true }).waitFor();
    await search.clear();
    await page.getByRole("button", { name: "main-stage" }).press("Enter");
    const details = page.getByRole("dialog", { name: "连接详情" });
    await details.getByText("21 / 24", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "关闭");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest("[role=dialog], dialog"))), true);
    await shot("connection-details");
    await page.keyboard.press("Escape");
    await details.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement.textContent === "main-stage");
    checks.push("alert navigation, search, filter, keyboard sheet, focus restored");

    await primary.getByRole("link", { name: "缓存与流量" }).click();
    await page.getByRole("heading", { name: "缓存与流量", exact: true, level: 1 }).waitFor();
    assert.equal(await page.getByRole("group", { name: "上游请求趋势" }).getByRole("img").count(), 6);
    await page.getByText("4,560", { exact: true }).waitFor();
    checks.push("request buckets and cache breakdown");

    await primary.getByRole("link", { name: "运行总览" }).click();
    await page.getByRole("heading", { name: "运行总览", exact: true }).waitFor();
    for (const [value, status] of [
      ["healthy", "本机正常"], ["collecting", "等待采样"], ["empty", "无活跃连接"],
      ["unconfigured", "未配置"], ["unavailable", "状态读取失败"], ["recovering", "等待恢复"],
      ["failed", "服务故障"], ["stale", "样本过期"],
    ]) {
      await scenario.selectOption(value);
      await page.locator("main").getByText(status, { exact: true }).first().waitFor();
      const metric = page.getByRole("region", { name: "连接指标" }).locator("strong").first();
      assert.equal(await metric.textContent(), value === "empty" ? "0" : value === "healthy" ? "64" : "—", stack + ":" + value);
    }
    await page.getByRole("button", { name: "刷新" }).click();
    await page.getByText("已刷新演示样本 · 1").waitFor();
    await page.getByRole("link", { name: "查看详情", exact: true }).click();
    await page.waitForFunction(() => document.activeElement.id === "evidence");
    await page.getByRole("heading", { name: "采样与恢复证据" }).waitFor();
    await shot("diagnostics-stale");
    checks.push("scenario states, missing vs zero, refresh, diagnostic deep link");

    await primary.getByRole("link", { name: "上游配置" }).click();
    const originField = page.getByRole("textbox", { name: "主站域名" });
    const review = page.getByRole("button", { name: "核对变更" });
    await originField.fill("http://invalid.example/");
    await review.click();
    await page.getByText("填写有效的主站、CDN 域名、频道和账户。").waitFor();
    await page.getByRole("textbox", { name: "原始网页地址" }).fill("https://demo.example/preview");
    await page.getByRole("button", { name: "模拟识别" }).click();
    await page.getByRole("button", { name: "填入候选配置" }).click();
    assert.equal(await originField.inputValue(), "renderer-ap.example");
    await review.click();
    const confirmation = page.getByRole("dialog", { name: "核对配置变更" });
    await confirmation.getByText("renderer-eu.example → renderer-ap.example").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "取消");
    await shot("configuration-diff");
    await confirmation.getByRole("button", { name: "取消" }).click();
    await confirmation.waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("button", { name: "模拟回滚" }).isEnabled(), false);
    await review.click();
    await confirmation.getByRole("button", { name: "确认模拟" }).click();
    await page.getByText("已应用演示配置。").waitFor();
    await page.getByRole("button", { name: "模拟回滚" }).click();
    await page.getByRole("dialog", { name: "核对模拟回滚" }).getByRole("button", { name: "确认模拟" }).click();
    await page.getByText("已恢复演示配置。").waitFor();
    assert.equal(await originField.inputValue(), "renderer-eu.example");
    checks.push("form validation, fixture discovery, preview, cancellation, apply, rollback");
    assert.deepEqual(badRequests, [], stack + " made a non-fixture request");
    assert.deepEqual(pageErrors, [], stack + " logged a browser error");
    checks.push("no API or external requests, no browser errors");
    report.results[stack] = { checks, assets: Object.fromEntries(bundles) };
    await page.close();
  }
  await writeFile(output + "/browser-report.json", JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  server?.kill();
}


