import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(700);

// 1) 天基光柱落地
await p.evaluate(() => { window.__ECHO__.jump(5); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(9000);
await p.evaluate(() => window.__ECHO__.aim(0));
await p.evaluate(() => window.__ECHO__.forceAttack());
const st0 = await p.evaluate(() => window.__ECHO__.strikes);
for (let i = 0; i < 90; i++) {
  await p.waitForTimeout(30);
  const op = await p.evaluate(() => Number(getComputedStyle(document.getElementById('beamFlash')).opacity));
  if ((await p.evaluate(() => window.__ECHO__.strikes)) > st0 && op > 0.55) break;
}
await p.screenshot({ path: '_verify/fx-orbital.png' });

// 2) 粉球外观
await p.evaluate(() => { window.__ECHO__.jump(4); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(9000);
await p.evaluate(() => { window.__ECHO__.forceAttack(); window.__ECHO__.aim(0); });
await p.waitForTimeout(700);
await p.screenshot({ path: '_verify/fx-orb.png' });

// 3) 闪避提示
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(6800);
await p.evaluate(() => { window.__ECHO__.onlyEnemy('E1'); });
await p.evaluate(() => window.__ECHO__.grantInvuln(3));
await p.evaluate(() => window.__ECHO__.forceAttack());
const d0 = await p.evaluate(() => window.__ECHO__.dodges);
for (let i = 0; i < 60; i++) {
  await p.waitForTimeout(40);
  if ((await p.evaluate(() => window.__ECHO__.dodges)) > d0) break;
}
await p.waitForTimeout(120);
await p.screenshot({ path: '_verify/fx-dodge.png' });
console.log('ok');
await b.close();
