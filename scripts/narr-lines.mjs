/** 采集实际播放的旁白台词，确认触发链路和语感 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
const seen = [];
await p.exposeFunction('__onLine', (t) => { if (t && !seen.includes(t)) seen.push(t); });

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.click('#startBtn');

// 监听字幕文本变化
await p.evaluate(() => {
  const el = document.getElementById('subtitle');
  let last = '';
  let stable = 0;
  setInterval(() => {
    const t = el.textContent || '';
    if (t === last) {
      stable++;
      if (stable === 6 && t) { window.__onLine(t); last = ''; stable = 0; }
    } else { last = t; stable = 0; }
  }, 120);
});

await p.waitForTimeout(3000);
// 第一次移动 + 冲刺 + 连跳
await p.keyboard.down('KeyW'); await p.waitForTimeout(900); await p.keyboard.up('KeyW');
await p.keyboard.down('ShiftLeft'); await p.keyboard.down('KeyW'); await p.waitForTimeout(600);
await p.keyboard.up('KeyW'); await p.keyboard.up('ShiftLeft');
for (let i = 0; i < 6; i++) { await p.keyboard.press('Space'); await p.waitForTimeout(160); }
await p.waitForTimeout(2500);

// 进 A 房，撞锁着的门，然后清场
await p.evaluate(() => window.__ECHO__.jump(1));
await p.waitForTimeout(2500);
await p.evaluate(() => window.__ECHO__.teleport(0, -9));
await p.waitForTimeout(1500);
await p.waitForTimeout(5200);
await p.evaluate(() => { window.__ECHO__.spawnAll(); });
await p.waitForTimeout(600);
await p.evaluate(() => window.__ECHO__.killAll());
await p.waitForTimeout(6000);

// 挂机（等 idle）
await p.waitForTimeout(14000);

// 死亡
await p.evaluate(() => window.__ECHO__.hurt(400));
await p.waitForTimeout(6000);

console.log('--- 实际播放的台词 ---');
console.log(seen.join('\n'));
console.log('--- errors ---');
console.log(errs.length ? errs.join('\n') : 'none');
await b.close();
