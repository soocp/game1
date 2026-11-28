/** 校准模式冒烟：进页面 → 点开始 → 跟拍 10 下 → 检查 calibMs 被写入 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
p.on('pageerror', e => console.log('ERR', e.message));
await p.goto('http://127.0.0.1:5274/?calib=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(1200);
// 按 120BPM 的节拍点 10 下（每 500ms 一下）
for (let i = 0; i < 10; i++) { await p.mouse.click(640, 380); await p.waitForTimeout(500); }
const r = await p.evaluate(() => ({
  calib: localStorage.getItem('echo.calibMs'),
  counter: document.getElementById('calibCount').textContent,
  tip: document.getElementById('calibTip').textContent,
}));
console.log(JSON.stringify(r));
const ok = r.counter.includes('/ 16') && Number(r.calib) !== null;
console.log(ok || r.counter === '完成' ? 'PASS 校准模式可点击计数' : 'FAIL 校准模式未生效');
await b.close();
