import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const dist = resolve("dist");
const target = resolve("dist/owner-native");
const manifest = JSON.parse(await readFile(resolve(dist,".vite/manifest.json"),"utf8"));
const entry = "native/index.html";
const files = new Set([entry]);
const done = new Set();
function collect(key) {
  if (done.has(key)) return;
  const item = manifest[key];
  assert.ok(item, "Missing build manifest entry " + key);
  done.add(key);
  [item.file, ...(item.css ?? []), ...(item.assets ?? [])].forEach(file=>files.add(file));
  [...(item.imports ?? []), ...(item.dynamicImports ?? [])].forEach(collect);
}
collect(entry);
assert.ok(![...done].some(name=>name.startsWith("react/")));
for (const file of files) {
  assert.ok(!file.startsWith("/") && !file.split("/").includes(".."));
  const dest=resolve(target,file);
  await mkdir(dirname(dest),{recursive:true});
  await copyFile(resolve(dist,file),dest);
}
await writeFile(resolve(target,"START-HERE.txt"),
  "Overseas Cache UI-R1 · Native TypeScript Owner preview\n\n"
  + "解压后在此目录运行 python -m http.server 5173 --bind 127.0.0.1\n"
  + "浏览器打开 http://127.0.0.1:5173/native/\n"
  + "登录页点击填入演示账号，再点击登录。\n"
  + "主题和导航在演示账户菜单，自动演练通过演示场景选择。\n", "utf8");
console.log("Native preview files:\n" + [...files].join("\n"));

