import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
p.on('pageerror', e => console.log('ERR', e.message));
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(800);
await p.evaluate(() => window.__ECHO__.jump(1));
for (let i=0;i<14;i++){
  await p.waitForTimeout(700);
  const s = await p.evaluate(() => ({
    beat: +window.__ECHO__.beat.toFixed(2),
    enemies: window.__ECHO__.enemies,
    beams: window.__ECHO__.beams,
    state: window.__ECHO__.state,
  }));
  console.log(JSON.stringify(s));
}
await b.close();
