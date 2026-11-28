/**
 * 稳定性回归：暂停不黑屏 / 点击画面可恢复 / 帧内异常不中断主循环 / 边界不越界
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.resolve('_verify');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
const ok = (n, c, d = '') => console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${d ? '  ' + d : ''}`);

await page.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await page.click('#startBtn');
await page.waitForTimeout(900);
await page.evaluate(() => window.__ECHO__.jump(1));
await page.waitForTimeout(1200);
await page.evaluate(() => window.__ECHO__.aim(0));
await page.waitForTimeout(200);

// ---- 1. 暂停层不能是黑屏：取画面中心区域平均亮度 ----
await page.keyboard.press('Escape');
await page.waitForTimeout(700);
const pausedVisible = await page.evaluate(() => !document.getElementById('pauseScreen').classList.contains('hidden'));
ok('ESC 进入暂停', pausedVisible);
await page.screenshot({ path: path.join(OUT, 'p01-pause.png') });

const shot = await page.screenshot();
// PNG 亮度采样交给 canvas 太麻烦，这里用 DOM 侧取像素：把截图塞回页面解码
const brightness = await page.evaluate(async (b64) => {
  const img = new Image();
  img.src = 'data:image/png;base64,' + b64;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = 200; c.height = 120;
  const g = c.getContext('2d');
  // 取画面中部（避开 HUD 文字），判断是否接近纯黑
  g.drawImage(img, img.width * 0.15, img.height * 0.3, img.width * 0.7, img.height * 0.4, 0, 0, 200, 120);
  const d = g.getImageData(0, 0, 200, 120).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 3;
  return sum / (d.length / 4);
}, shot.toString('base64'));
ok('暂停画面不是纯黑（能看到场景）', brightness > 6, `平均亮度=${brightness.toFixed(1)}`);

// ---- 2. 暂停时点击画面即可恢复（不需要点按钮）----
await page.mouse.click(640, 380);
await page.waitForTimeout(800);
const afterClick = await page.evaluate(() => ({
  state: window.__ECHO__.state,
  pauseHidden: document.getElementById('pauseScreen').classList.contains('hidden'),
}));
ok('暂停时点击画面可恢复', afterClick.state === 'playing' && afterClick.pauseHidden, JSON.stringify(afterClick));

// ---- 3. 帧内异常不中断主循环 ----
const beatBefore = await page.evaluate(() => window.__ECHO__.beat);
await page.evaluate(() => window.__ECHO__.crashNextFrame());
await page.waitForTimeout(1200);
const after = await page.evaluate(() => ({
  beat: window.__ECHO__.beat,
  state: window.__ECHO__.state,
  banner: document.getElementById('fatalBar').classList.contains('on'),
  bannerText: document.getElementById('fatalBar').textContent,
}));
ok('帧内异常后循环仍在跑（beat 继续前进）', after.beat > beatBefore + 0.2,
  `beat ${beatBefore.toFixed(2)} → ${after.beat.toFixed(2)}`);
ok('异常被记录到错误条而不是静默卡死', after.banner, after.bannerText);

// ---- 4. 边界约束：从各个方向冲刺都出不去 ----
const bounds = await page.evaluate(() => {
  const p = window.__ECHO__.player;
  return { x: p.x, z: p.z };
});
const dirs = [['KeyW', 0], ['KeyS', 0], ['KeyA', 0], ['KeyD', 0]];
let escaped = false;
for (const [key] of dirs) {
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down(key);
  await page.waitForTimeout(1400);
  await page.keyboard.up(key);
  await page.keyboard.up('ShiftLeft');
  const p = await page.evaluate(() => window.__ECHO__.player);
  if (Math.abs(p.x) > 13.2 || Math.abs(p.z) > 13.2) {
    escaped = true;
    console.log('  越界:', key, p.x.toFixed(2), p.z.toFixed(2));
  }
}
ok('四个方向冲刺都不会离开房间', !escaped, `起点 ${bounds.x.toFixed(1)},${bounds.z.toFixed(1)}`);

// ---- 5. 恢复后仍可正常推进（吃拍）----
const b1 = await page.evaluate(() => window.__ECHO__.beat);
await page.waitForTimeout(1000);
const b2 = await page.evaluate(() => window.__ECHO__.beat);
ok('音乐时钟持续前进', b2 > b1, `${b1.toFixed(2)} → ${b2.toFixed(2)}`);

console.log('--- page errors ---');
console.log(errors.length ? errors.join('\n') : 'none');
await browser.close();
