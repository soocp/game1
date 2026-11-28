import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForTimeout(900);
await p.screenshot({ path: '_verify/final-title.png' });
await p.click('#startBtn');
await p.waitForTimeout(400);
await p.evaluate(() => window.__ECHO__.jump(1));
await p.waitForTimeout(6300);
await p.evaluate(() => window.__ECHO__.fireAt(0));
await p.waitForTimeout(180);
await p.screenshot({ path: '_verify/final-combat.png' });
await p.evaluate(() => window.__ECHO__.jump(7));
await p.waitForTimeout(4600);
await p.screenshot({ path: '_verify/final-boss.png' });
await b.close();
