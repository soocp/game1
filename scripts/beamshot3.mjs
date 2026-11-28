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
await p.evaluate(() => {
  const el = document.getElementById('beamFlash');
  el.classList.remove('on');
  void el.offsetWidth;
  el.classList.add('on');
  // 等动画真的跑到 35%~55% 再返回，保证截图抓到峰值
  return new Promise((res) => {
    const tick = () => {
      const a = el.getAnimations()[0];
      const t = a ? (a.currentTime ?? 0) : 0;
      if (t > 240) return res(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
});
await p.screenshot({ path: '_verify/beam-overlay.png' });
console.log('captured at peak');
await b.close();
