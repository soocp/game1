import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(800);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(3000);
await p.evaluate(() => window.__ECHO__.spawnAll());
await p.waitForTimeout(500);
for (let i = 0; i < 3; i++) {
  await p.evaluate(() => { window.__ECHO__.ensureTarget(); window.__ECHO__.godEnemies(); window.__ECHO__.probeShot(0); });
  await p.waitForTimeout(420);
}
await p.screenshot({ path: '_verify/combo.png' });
// 清场瞬间
await p.evaluate(() => { window.__ECHO__.spawnAll(); window.__ECHO__.killAll(); });
await p.waitForTimeout(140);
await p.screenshot({ path: '_verify/clear-burst.png' });
console.log('ok');
await b.close();
