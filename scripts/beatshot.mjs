/**
 * 节拍表现截图：按「拍内相位」而不是按秒截图，
 * 才能证明敌人的动作确实落在拍上（而不是随便动）。
 * 运行：node scripts/beatshot.mjs
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const shoot = [
  { room: 1, name: 'A-e1', at: [0.5, 1.04] },
  { room: 3, name: 'B-e2', at: [0.6, 2.4] },
  { room: 4, name: 'C-e3', at: [0.55, 0.96] },
  { room: 5, name: 'D-e4', at: [0.5, 1.6] },
];

fs.mkdirSync('_verify/beat', { recursive: true });
const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });

await page.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await page.click('#startBtn');
await page.waitForTimeout(500);

for (const s of shoot) {
  await page.evaluate((r) => window.__ECHO__.jump(r), s.room);
  // 等谱面把第一只怪刷出来（各房都在 beat 8）
  await page.waitForFunction(() => window.__ECHO__.enemies > 0, null, { timeout: 20000, polling: 30 })
    .catch(() => undefined);
  // 站近一点并对准第一个敌人，方便看清环/文字
  await page.evaluate(() => {
    window.__ECHO__.teleport(0, 4);
    window.__ECHO__.aim(0);
  });
  await page.waitForTimeout(150);
  for (const target of s.at) {
    // 等到目标拍相位（周期 4 拍），再立刻截图
    await page.waitForFunction(
      (t) => {
        const b = window.__ECHO__.beat % 4;
        return Math.abs(b - t) < 0.06;
      },
      target,
      { timeout: 8000, polling: 8 },
    ).catch(() => undefined);
    const beat = await page.evaluate(() => window.__ECHO__.beat);
    await page.screenshot({ path: `_verify/beat/${s.name}-beat${target.toFixed(2)}.png` });
    console.log(`${s.name} 目标相位 ${target} 实拍 beat=${beat.toFixed(2)}`);
  }
}

if (errs.length) console.log(errs.join('\n'));
await browser.close();
