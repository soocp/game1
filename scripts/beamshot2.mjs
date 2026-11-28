import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(700);
await p.evaluate(() => { window.__ECHO__.jump(5); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(6000);
// 直接触发覆盖层，单独验证"光柱"视觉
await p.evaluate(() => {
  const el = document.getElementById('beamFlash');
  el.classList.remove('on');
  void el.offsetWidth;
  el.classList.add('on');
});
await p.waitForTimeout(110);
const op = await p.evaluate(() => getComputedStyle(document.getElementById('beamFlash')).opacity);
await p.screenshot({ path: '_verify/beam-overlay.png' });
console.log('op=', op);
await b.close();
