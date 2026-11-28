import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(2600);
await p.screenshot({ path: '_verify/narr-wake.png' });
await p.evaluate(() => window.__ECHO__.jump(4));
await p.waitForTimeout(2600);
await p.screenshot({ path: '_verify/narr-room.png' });
console.log('subtitle:', await p.evaluate(() => document.getElementById('subtitle').textContent));
await b.close();
