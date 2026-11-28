import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.click('#startBtn');
await p.waitForTimeout(400);
await p.evaluate(() => window.__ECHO__.jump(4)); // C 房：3 只怪，火力最密
await p.waitForTimeout(6000);
// 等下一轮攻击的预警出现（轮次计数变化）后立刻截图
const n0 = await p.evaluate(() => window.__ECHO__.attackTimes.length);
for (let i = 0; i < 120; i++) {
  const n = await p.evaluate(() => window.__ECHO__.attackTimes.length);
  if (n > n0) break;
  await p.waitForTimeout(50);
}
await p.waitForTimeout(180);
await p.screenshot({ path: '_verify/warn-frame.png' });
console.log('captured, rounds=', await p.evaluate(() => window.__ECHO__.attackTimes.length),
  'beams=', await p.evaluate(() => window.__ECHO__.beams));
await b.close();
