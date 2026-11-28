/**
 * 复现脚本：冲刺穿墙 / 卡在房间外
 * 判定：玩家中心是否越出房间 AABB（越界即穿墙，外面是纯黑虚空）
 */
import { chromium } from 'playwright-core';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

await page.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await page.click('#startBtn');
await page.waitForTimeout(600);
await page.evaluate(() => window.__ECHO__.jump(1));
await page.waitForTimeout(800);

const bounds = { w: 26, d: 26 };

// 记录帧间隔，确认无头环境确实是低帧率（低帧率 + 冲刺 = 大步长）
const fps = await page.evaluate(async () => {
  const samples = [];
  let last = performance.now();
  await new Promise((res) => {
    let n = 0;
    const tick = () => {
      const t = performance.now();
      samples.push(t - last);
      last = t;
      if (++n < 40) requestAnimationFrame(tick); else res();
    };
    requestAnimationFrame(tick);
  });
  samples.sort((a, b) => a - b);
  return { median: samples[20].toFixed(1), max: samples[samples.length - 1].toFixed(1) };
});
console.log('帧间隔(ms):', JSON.stringify(fps));

// 朝后墙冲刺：W + Shift 冲 3 秒（后墙在 +Z 方向，先转身 180°）
await page.evaluate(() => { window.__ECHO__.aim(0); });
await page.keyboard.down('ShiftLeft');
await page.keyboard.down('KeyS'); // 往 +Z（身后）冲
const track = [];
for (let i = 0; i < 12; i++) {
  await page.waitForTimeout(250);
  const p = await page.evaluate(() => window.__ECHO__.player);
  track.push(`${p.x.toFixed(1)},${p.z.toFixed(1)}`);
  const out = Math.abs(p.x) > bounds.w / 2 || Math.abs(p.z) > bounds.d / 2;
  if (out) {
    console.log('穿墙！位置超出房间:', p.x.toFixed(2), p.z.toFixed(2));
    break;
  }
}
await page.keyboard.up('KeyS');
await page.keyboard.up('ShiftLeft');
console.log('轨迹:', track.join(' | '));
const final = await page.evaluate(() => window.__ECHO__.player);
const escaped = Math.abs(final.x) > bounds.w / 2 || Math.abs(final.z) > bounds.d / 2;
console.log(escaped ? '结果：FAIL —— 玩家在房间外（黑屏+卡住）' : '结果：PASS —— 仍在房间内');
await page.screenshot({ path: '_verify/repro-after-dash.png' });
await browser.close();
