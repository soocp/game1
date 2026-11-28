import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(700);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(6500);
await p.evaluate(() => { window.__ECHO__.onlyEnemy('E1'); window.__ECHO__.aim(0); });
await p.evaluate(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(200);
await p.screenshot({ path: '_verify/threat-laser.png' });

await p.evaluate(() => { window.__ECHO__.jump(5); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(9000);
await p.evaluate(() => { window.__ECHO__.onlyEnemy('E4'); window.__ECHO__.aim(0); });
await p.evaluate(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(320);
await p.screenshot({ path: '_verify/threat-strike.png' });
console.log('ok', JSON.stringify(await p.evaluate(() => ({
  on: document.getElementById('threat').classList.contains('on'),
  lvl: getComputedStyle(document.getElementById('threat')).getPropertyValue('--threat'),
}))));
await b.close();
