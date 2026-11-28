import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(700);
await p.evaluate(() => window.__ECHO__.jump(1));
await p.waitForTimeout(7000);
await p.evaluate(() => { window.__ECHO__.setAutoAttack(false); window.__ECHO__.onlyEnemy('E1'); window.__ECHO__.aim(0); });
await p.waitForTimeout(400);
await p.screenshot({ path: '_verify/shape-white.png' });
await p.evaluate(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(280);
await p.screenshot({ path: '_verify/shape-white-laser.png' });

await p.evaluate(() => { window.__ECHO__.onlyEnemy('E2'); window.__ECHO__.aim(0); });
await p.waitForTimeout(400);
await p.evaluate(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(300);
await p.screenshot({ path: '_verify/shape-red-spread.png' });
console.log('ok');
await b.close();
