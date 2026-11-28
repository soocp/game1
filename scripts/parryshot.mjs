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
await p.waitForTimeout(3500);
await p.evaluate(() => { window.__ECHO__.spawnAll(); window.__ECHO__.aim(0); });
await p.waitForTimeout(600);

// 挡下激光：等到命中那一刻截图
await p.evaluate(() => { window.__ECHO__.onlyEnemy('E1'); window.__ECHO__.aim(0); window.__ECHO__.forceAttack(); });
await p.waitForTimeout(300);
await p.evaluate(() => window.__ECHO__.parryNow());
await p.waitForTimeout(330);
await p.screenshot({ path: '_verify/parry-fx.png' });
console.log('parries=', await p.evaluate(() => window.__ECHO__.parries));
await b.close();
