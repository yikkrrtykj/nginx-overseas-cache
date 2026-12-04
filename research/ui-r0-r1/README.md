# Overseas Cache · UI-R1 Owner 预览

Native TypeScript 是后续产品实施候选。默认方案为 Neutral Dark 与顶部五页。主题和导航方案可从「演示账户」菜单切换。React + shadcn/ui 继续保留为 [原型历史对照](UI-R1.md)。

## 打开预览

从 [Draft PR #22](https://github.com/yikkrrtykj/nginx-overseas-cache/pull/22) 下载 `ui-r1-native-preview`，解压后在解压目录运行：

```sh
python -m http.server 5173 --bind 127.0.0.1
```

打开 [Native 预览](http://127.0.0.1:5173/native/)，点击「填入演示账号」和「登录」。打开「自动故障演练」可观察每 4 秒更新的新合成样本。网页识别支持 `https://demo.example/preview` 和可选的 `https://demo.example/assets/view.js`。识别后的配置操作使用合成值 `DEMO-TOKEN`。

预览包包含已验证构建中的 Native 资源。直接使用本地 HTTP 服务器即可打开。浏览器偏好只保存主题和导航布局。演示账户、草稿、配置历史和凭据输入仅用于当前会话。

## 从源码运行

在本目录使用 Node.js 24：

```sh
npm ci
npm run dev
npm run build
npx playwright install chromium
npm run test:browser
node native/pack-preview.mjs
```

`/native/` 为当前最终设计候选，`/react/` 为前轮历史对照。验证输出位于 `dist/evidence/`，Native 预览包目录为 `dist/owner-native/`。可用 `UI_CHROME` 指定本机 Chromium。

- [设计合同](DESIGN.md)
- [功能与 API 映射](FEATURE-MAPPING.md)
- [Owner 资格报告](OWNER-QUALIFICATION.md)
- [UI-R2 实施计划](UI-R2-PLAN.md)

[Issue #21](https://github.com/yikkrrtykj/nginx-overseas-cache/issues/21) 继续跟踪。**PRODUCTION HOLD**。

