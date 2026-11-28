import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.click('#startBtn');
await p.waitForTimeout(500);
await p.evaluate(() => window.__ECHO__.jump(1));
await p.waitForTimeout(6000);
const m = await p.evaluate(() => {
  const r = (id) => { const e = document.getElementById(id); const b = e.getBoundingClientRect(); return { id, x: b.x, y: b.y, w: b.width, h: b.height, text: e.textContent }; };
  return [r('room-title'), r('roomTag'), r('toast'), { vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio }];
});
console.log(JSON.stringify(m, null, 1));
await b.close();
