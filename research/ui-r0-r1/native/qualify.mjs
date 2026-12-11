import assert from "node:assert/strict";

const sizes = [[1920,1080],[1600,900],[1440,900],[1366,768],[1280,720],[1024,768],[768,1024],[390,844]];
const screenshotCases = ["empty","live","nginx","disk","stale","partial","maintenance","fallback","mismatch","retained","multi"];
export async function qualifyNative(page, shot, base) {
  const checks = [];
  const main = page.getByRole("main");
  const nav = page.getByRole("navigation",{name:"主导航"});
  const preset = page.getByRole("combobox",{name:"演示场景"});
  const title = () => page.locator("#page-title").textContent();
  async function check(name, run) { await run(); checks.push(name); }
  async function login() {
    await page.getByRole("button",{name:"填入演示账号"}).click();
    await page.getByRole("button",{name:"登录",exact:true}).press("Enter");
    await page.locator("#page-title").waitFor();
  }
  async function preference(label,value) {
    const menu=page.locator("#preferences");
    if (!await menu.evaluate(el=>el.open)) await menu.locator("summary").click();
    await menu.getByLabel(label,{exact:true}).selectOption(value);
    if (await menu.evaluate(el=>el.open)) await menu.locator("summary").click();
  }
  async function route(name) {
    await nav.getByRole("link",{name, exact:true}).click();
    await page.getByRole("heading",{name,exact:true,level:1}).waitFor();
  }
  function selectedTheme() { return page.locator("html").getAttribute("data-theme"); }
  async function contrast() {
    const ratios = await page.evaluate(()=>{
      const theme=getComputedStyle(document.documentElement);
      const luma=(hex)=>{
        const c=hex.trim().slice(1);
        const chars=c.length===3?c.split("").map(x=>x+x):c.match(/.{2}/g);
        return chars.map(x=>parseInt(x,16)/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4)
          .reduce((sum,x,i)=>sum+x*[0.2126,0.7152,0.0722][i],0);
      };
      const pair=(a,b)=>{
        const x=luma(theme.getPropertyValue(a)), y=luma(theme.getPropertyValue(b));
        return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
      };
      return {
        body:pair("--foreground","--background"), text:pair("--foreground","--card"), muted:pair("--muted","--card"),
        primary:pair("--primary","--primary-ink"), good:pair("--good","--good-fill"), warn:pair("--warn","--warn-fill"),
        bad:pair("--bad","--bad-fill"), border:pair("--input","--layer"), focus:pair("--ring","--card"),
      };
    });
    for (const [key,ratio] of Object.entries(ratios)) assert.ok(ratio >= (["border","focus"].includes(key)?3:4.5), key+" contrast "+ratio);
    return ratios;
  }
  await check("账号登录、失败提示与键盘进入",async()=>{
    await page.getByRole("heading",{name:"登录运维控制台"}).waitFor();
    await shot("login-dark");
    await page.getByLabel("演示用户名").fill("wrong");
    await page.getByLabel("演示密码").fill("fake");
    await page.getByRole("button",{name:"登录",exact:true}).click();
    await page.getByText("演示账号或密码不正确。").waitFor();
    await login();
    assert.equal(await title(),"运行总览");
    assert.equal(await page.evaluate(()=>document.activeElement.id),"page-title");
    assert.equal(await selectedTheme(),"dark");
  });
  const ratios={};
  for (const theme of ["dark","light"]) {
    await preference("主题",theme);
    ratios[theme]=await contrast();
    for (const [width,height] of sizes) {
      await check(theme+" "+width+"×"+height,async()=>{
        await page.setViewportSize({width,height});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),theme+" overview overflow "+width);
        await shot("overview-"+theme+"-"+width);
        await route("系统诊断");
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),theme+" diagnostics overflow "+width);
        if (width===1440 || width===390) await shot("diagnostics-"+theme+"-"+width,true);
        await route("上游配置");
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),theme+" config overflow "+width);
        if (width===1440) await shot("configuration-"+theme);
        await route("运行总览");
      });
    }
  }
  await check("跟随系统、跨刷新持久化与实际配色变化",async()=>{
    await preference("主题","system");
    await page.emulateMedia({colorScheme:"light"});
    await page.waitForFunction(()=>document.documentElement.dataset.theme==="light");
    await page.emulateMedia({colorScheme:"dark"});
    await page.waitForFunction(()=>document.documentElement.dataset.theme==="dark");
    await page.reload();
    assert.equal(await selectedTheme(),"dark");
    await login();
    await nav.waitFor();
    const menu=page.locator("#preferences");
    await menu.locator("summary").click();
    assert.equal(await menu.getByLabel("主题",{exact:true}).inputValue(),"system");
    await menu.locator("summary").click();
    await preference("主题","dark");
  });

  const navigation=[];
  for (const [scheme,count] of [["side",5],["top",5],["compact",3]]) {
    await check("实际导航任务 "+scheme,async()=>{
      await page.setViewportSize({width:1440,height:900});
      await preference("导航布局",scheme);
      await route("运行总览");
      await preset.selectOption("business");
      assert.equal(await nav.getByRole("link").count(),count);
      const width=await page.locator(".content").evaluate(el=>Math.round(el.getBoundingClientRect().width));
      await shot("navigation-"+scheme);
      await main.getByRole("link",{name:"查看连接",exact:true}).click();
      await page.waitForFunction(()=>document.activeElement.id==="group-main-stage");
      assert.equal(await title(),scheme==="compact"?"运行总览":"共享连接");
      const table=page.getByRole("region",{name:"共享连接表格"});
      await page.getByRole("searchbox",{name:"搜索共享组"}).fill("main");
      await page.getByLabel("筛选上游状态").selectOption("pending");
      assert.equal(await table.locator("tbody tr").count(),1);
      await page.getByRole("searchbox",{name:"搜索共享组"}).clear();
      await page.getByLabel("筛选上游状态").selectOption("all");
      await route("运行总览");
      if (scheme==="compact") await main.getByRole("link",{name:"查看流量",exact:true}).click();
      else await route("缓存与流量");
      assert.equal(await page.getByRole("group",{name:"上游请求趋势"}).getByRole("img").count(),6);
      await route("系统诊断");
      await page.getByRole("region",{name:"管理入口与安全回退"}).waitFor();
      await route("上游配置");
      await page.getByLabel("F12 资源地址（可选）").waitFor();
      navigation.push({scheme,entries:count,contentWidth:width,connectionFromAlert:1,trafficFromOverview:1});
    });
  }
  await preference("导航布局","top");
  await route("系统诊断");

  await check("完整诊断字段与证据锚点",async()=>{
    await preset.selectOption("live");
    for(const name of ["Nginx","Admin","Fanout","Diagnostics","Config Helper","Config Socket","Recovery Service"]) {
      await main.getByText(name,{exact:true}).waitFor();
    }
    for(const field of ["安装 Commit","安装事务","配置事务","Recovery Gate","原始快照完整性","Nginx 恢复状态","安全回退","LAN 入口","回环入口",
      "保留空间","自动安全更新","服务重启策略","自动系统重启","APT 活动","系统待重启","采样时效"]) {
      await main.getByText(field,{exact:true}).first().waitFor();
    }
    assert.equal(await main.locator("details").count(),0);
  });
  for (const scenario of screenshotCases) {
    await check("状态 "+scenario,async()=>{
      await preset.selectOption(scenario);
      if (["empty","live","stale"].includes(scenario)) {
        await route("运行总览");
        const client=page.locator('[data-metric="内网客户端"]');
        assert.equal(await client.textContent(),scenario==="empty"?"0":scenario==="stale"?"—":"64");
        await shot("state-"+scenario,true);
        await route("系统诊断");
      } else {
        if (scenario==="disk") await main.getByText("93.0%",{exact:true}).waitFor();
        if (scenario==="nginx") await main.getByText("Nginx · 服务故障",{exact:true}).waitFor();
        if (scenario==="partial") {
          assert.equal(await page.getByRole("progressbar",{name:"缓存卷空间压力"}).count(),0);
          await main.getByText("上次空间压力",{exact:true}).waitFor();
          await page.locator("#service-diagnostics").getByText("证据过期",{exact:true}).waitFor();
          await page.locator("#service-nginx").getByText("运行中",{exact:true}).waitFor();
        }
        if (scenario==="maintenance") await main.getByText("活动中",{exact:true}).first().waitFor();
        if (scenario==="fallback") await main.getByText("仅回环 · 恢复 LAN 需授权",{exact:true}).waitFor();
        if (scenario==="mismatch") await main.getByText("Admin · 运行映像不一致",{exact:true}).waitFor();
        if (scenario==="retained") await page.locator("#diag-alerts").getByText(/历史错误保留/).waitFor();
        if (scenario==="multi") {
          assert.ok(await page.locator("#diag-alerts .alert").count()>=5);
          await page.getByRole("link",{name:"查看证据",exact:true}).first().click();
          await page.waitForFunction(()=>document.activeElement.id!=="page-title"&&document.activeElement.id!=="");
        }
        await shot("state-"+scenario,true);
      }
    });
  }

  await check("自动刷新更新数值、保留键盘焦点与组件位置",async()=>{
    await route("运行总览");
    await preset.selectOption("live");
    await page.getByRole("button",{name:"立即刷新"}).focus();
    const metric=page.locator('[data-metric="内网客户端"]');
    const before=await metric.textContent();
    const rect=await metric.boundingBox();
    await page.clock.runFor(4000);
    assert.notEqual(await metric.textContent(),before);
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),"立即刷新");
    assert.equal((await metric.boundingBox()).y,rect.y);
  });
  await check("自动故障、过期、失败与恢复演练",async()=>{
    await preset.selectOption("cycle");
    await page.clock.runFor(8000);
    await main.getByText("主舞台上游握手未完成",{exact:true}).waitFor();
    assert.equal(await page.locator('[data-metric="海外连接"]').textContent(),"4");
    assert.equal(await page.locator('[data-metric="已确认握手"]').textContent(),"63");
    await page.clock.runFor(4000);
    await main.getByText("Nginx · 服务故障",{exact:true}).waitFor();
    await page.clock.runFor(4000);
    await main.getByText("Diagnostics · 采样证据已过期",{exact:true}).waitFor();
    await page.clock.runFor(4000);
    await main.getByText("采集请求失败",{exact:true}).waitFor();
    assert.equal(await page.locator('[data-metric="内网客户端"]').textContent(),"—");
    await page.clock.runFor(4000);
    await main.getByText("Nginx · 正在恢复",{exact:true}).waitFor();
    await page.clock.runFor(4000);
    await page.getByLabel("样本状态").getByText("本机正常",{exact:true}).waitFor();
  });
  await check("刷新保持抽屉、Tab 环绕、Escape 返回原焦点",async()=>{
    await preset.selectOption("business");
    await route("共享连接");
    const detailButton=page.getByRole("button",{name:"main-stage"});
    await detailButton.press("Enter");
    const dialog=page.getByRole("dialog",{name:"连接详情"});
    await dialog.getByText("已连接",{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),"关闭");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.ok(await page.evaluate(()=>Boolean(document.activeElement.closest("dialog"))));
    await page.clock.runFor(8000);
    await dialog.waitFor();
    await shot("connection-detail-dark");
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    await page.waitForFunction(()=>document.activeElement.id==="group-main-stage");
  });
  await check("刷新保持诊断滚动和深链接",async()=>{
    await page.setViewportSize({width:390,height:844});
    await route("系统诊断");
    await page.locator("#diag-maintenance").scrollIntoViewIfNeeded();
    const before=await page.evaluate(()=>[location.hash,scrollY]);
    assert.ok(before[1]>0);
    await page.clock.runFor(4000);
    assert.deepEqual(await page.evaluate(()=>[location.hash,scrollY]),before);
    await page.setViewportSize({width:1440,height:900});
  });
  await check("配置输入、长文本、校验、失败、确认和备份回滚",async()=>{
    await route("上游配置");
    const origin=page.getByLabel("主站域名");
    const review=page.getByRole("button",{name:"核对变更"});
    await origin.fill("https://invalid.example");
    await review.click();
    await main.getByText(/有效的 .example/).waitFor();
    await origin.fill("really-long-"+"sample".repeat(14)+".example");
    await page.clock.runFor(8000);
    assert.ok((await origin.inputValue()).startsWith("really-long-"));
    assert.equal(await page.evaluate(()=>document.activeElement.name),"originHost");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await main.getByText("未保存修改",{exact:true}).waitFor();
    const sourceUrl=page.getByLabel("原始网页地址");
    const resourceUrl=page.getByLabel("F12 资源地址（可选）");
    assert.equal(await sourceUrl.getAttribute("type"),"password");
    assert.equal(await resourceUrl.getAttribute("type"),"password");
    await sourceUrl.fill("https://demo.example/preview?token=fixture-rejected");
    await page.getByRole("button",{name:"模拟识别"}).click();
    await main.getByText("请核对示例网页和 F12 资源地址。").waitFor();
    assert.equal(await sourceUrl.inputValue(),"");
    await sourceUrl.fill("https://demo.example/preview");
    await page.getByLabel("F12 资源地址（可选）").fill("https://demo.example/assets/view.js");
    await page.getByRole("button",{name:"模拟识别"}).click();
    await page.getByRole("button",{name:"填入候选配置"}).click();
    assert.equal(await origin.inputValue(),"renderer-ap.example");
    await review.click();
    await main.getByText(/合成 Token DEMO-TOKEN/).waitFor();
    await page.getByLabel("Token",{exact:false}).fill("DEMO-TOKEN");
    await page.getByLabel("模拟应用结果").selectOption("failure");
    await review.click();
    const dialog=page.getByRole("dialog",{name:"核对配置变更"});
    await dialog.getByText("renderer-eu.example → renderer-ap.example").waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),"取消");
    await shot("configuration-diff-dark");
    await dialog.getByRole("button",{name:"确认模拟"}).click();
    await main.getByText(/正在模拟应用|正在模拟回滚/).waitFor();
    await page.clock.runFor(650);
    await main.getByText(/应用失败/).waitFor();
    await shot("configuration-failed-dark");
    assert.equal(await origin.inputValue(),"renderer-ap.example");
    await page.getByLabel("模拟应用结果").selectOption("success");
    await review.click();
    await dialog.getByRole("button",{name:"取消"}).click();
    await dialog.waitFor({state:"hidden"});
    await review.click();
    await dialog.getByRole("button",{name:"确认模拟"}).click();
    await main.getByText(/正在模拟应用|正在模拟回滚/).waitFor();
    await page.clock.runFor(650);
    await main.getByText("已应用演示配置。").waitFor();
    await page.getByRole("button",{name:"选择回滚"}).first().click();
    await page.getByRole("dialog",{name:"核对模拟回滚"}).getByRole("button",{name:"确认模拟"}).click();
    await main.getByText(/正在模拟应用|正在模拟回滚/).waitFor();
    await page.clock.runFor(650);
    await main.getByText("已恢复演示配置。").waitFor();
    assert.equal(await origin.inputValue(),"renderer-eu.example");
  });
  await check("修改演示密码、会话结束与退出登录",async()=>{
    await page.locator("#preferences summary").click();
    await page.getByRole("button",{name:"修改密码",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"修改演示密码"});
    await dialog.getByLabel("当前演示密码").fill("demo-password-01");
    await dialog.getByLabel("新演示密码").fill("demo-password-02");
    await dialog.getByRole("button",{name:"保存演示密码"}).click();
    await page.getByText("演示密码已更新，请重新登录。").waitFor();
    await login();
    await page.locator("#preferences summary").click();
    await page.getByRole("button",{name:"退出登录"}).click();
    await page.getByRole("heading",{name:"登录运维控制台"}).waitFor();
    assert.ok(page.url().startsWith(base));
    const keys=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("overseas-cache-ui-review.")).sort());
    assert.deepEqual(keys,["overseas-cache-ui-review.navigation","overseas-cache-ui-review.theme"]);
  });
  return {checks, ratios,navigation};
}

