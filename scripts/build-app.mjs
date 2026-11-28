/**
 * 离线打包：不依赖 npx 下载（网络不稳时的兜底）
 * 1) 组 staging：package.json + dist + electron
 * 2) 用 @electron/asar 生成 app.asar
 * 3) 以已有 release3 为骨架复制出 release4，仅替换 app.asar
 */
import { createPackage } from 'file:///C:/Users/HP/AppData/Local/npm-cache/_npx/c8515cea3fbdbd5f/node_modules/@electron/asar/lib/asar.js';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const STAGE = path.join(ROOT, process.env.STAGE_DIR ?? '.stage');
// 用法：node scripts/build-app.mjs [骨架目录] [输出目录]
// 骨架 = 上一版打好的目录（含 Electron 运行时），只替换里面的 app.asar
const SKELETON_DIR = process.argv[2] ?? 'release3';
const OUT_DIR = process.argv[3] ?? 'release4';
const APP_NAME = 'EchoTerminus-BeatSync-win32-x64';
const SKELETON = path.join(ROOT, SKELETON_DIR, APP_NAME);
const OUT = path.join(ROOT, OUT_DIR, APP_NAME);

// 沙箱环境里 rmSync 目录可能被拦（转 trash 失败），降级为改名后重试
function cleanDir(target) {
  try {
    fs.rmSync(target, { recursive: true, force: true });
    return;
  } catch {
    try {
      fs.renameSync(target, `${target}.old-${Date.now()}`);
    } catch {
      /* 清不掉就覆盖写 */
    }
  }
}

cleanDir(STAGE);
fs.mkdirSync(STAGE, { recursive: true });

for (const item of ['package.json', 'dist', 'electron']) {
  fs.cpSync(path.join(ROOT, item), path.join(STAGE, item), { recursive: true });
}
// 打包里也只保留必要字段
const pkg = JSON.parse(fs.readFileSync(path.join(STAGE, 'package.json'), 'utf8'));
if (process.env.APP_VERSION) pkg.version = process.env.APP_VERSION;
pkg.devDependencies = {};
pkg.dependencies = {};
fs.writeFileSync(path.join(STAGE, 'package.json'), JSON.stringify(pkg, null, 2));

// 注意：asar 不能生成在 staging 目录内部，否则会把自身也打包进去（asar 里出现嵌套 app.asar，
// Electron 读起来会直接失败，表现为「双击没反应」）
const ASAR_DIR = path.join(ROOT, '.asar-out');
cleanDir(ASAR_DIR);
fs.mkdirSync(ASAR_DIR, { recursive: true });
const asarPath = path.join(ASAR_DIR, 'app.asar');
await createPackage(STAGE, asarPath);

cleanDir(OUT);
fs.cpSync(SKELETON, OUT, { recursive: true });
fs.copyFileSync(asarPath, path.join(OUT, 'resources', 'app.asar'));

// ---------- 体积优化：只保留中文/英文语言包（55 个 → 2 个，省 ~45MB） ----------
const LOCALES_KEEP = new Set(['zh-CN.pak', 'en-US.pak', 'zh-TW.pak']);
const localeDir = path.join(OUT, 'locales');
if (fs.existsSync(localeDir)) {
  let removed = 0;
  let freed = 0;
  for (const f of fs.readdirSync(localeDir)) {
    if (LOCALES_KEEP.has(f)) continue;
    const fp = path.join(localeDir, f);
    try {
      freed += fs.statSync(fp).size;
      fs.unlinkSync(fp);
      removed++;
    } catch {
      /* 被占用就跳过 */
    }
  }
  console.log(`locales: 删除 ${removed} 个语言包，释放 ${(freed / 1048576).toFixed(1)}MB`);
}

// ---------- 体积优化：可选瘦身（SLIM=1） ----------
// dxcompiler.dll 只给 Dawn/WebGPU 用，本项目是 WebGL2，删掉省 25MB。
// 极老的显卡驱动上如果启动异常，把上一版的这个文件拷回来即可。
if (process.env.SLIM === '1') {
  const OPTIONAL = ['dxcompiler.dll'];
  let freed = 0;
  for (const f of OPTIONAL) {
    const fp = path.join(OUT, f);
    if (!fs.existsSync(fp)) continue;
    freed += fs.statSync(fp).size;
    try {
      fs.unlinkSync(fp);
    } catch {
      /* 被占用就跳过 */
    }
  }
  console.log(`slim: 删除可选组件，释放 ${(freed / 1048576).toFixed(1)}MB`);
}

console.log('built', OUT);
