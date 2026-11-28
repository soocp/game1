import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
p.on('pageerror', e => console.log('ERR', e.message));
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(700);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(3000);
await p.evaluate(() => { window.__ECHO__.onlyEnemy('E1'); window.__ECHO__.aim(0); window.__ECHO__.forceAttack(); });
await p.waitForTimeout(300);
await p.evaluate(() => window.__ECHO__.parryNow());
for (let i = 0; i < 10; i++) {
  const st = await p.evaluate(() => {
    const el = document.getElementById('parryFx');
    return {
      cls: el.className,
      op: getComputedStyle(el).opacity,
      parries: window.__ECHO__.parries,
    };
  });
  console.log(i * 60, JSON.stringify(st));
  await p.waitForTimeout(60);
}
await b.close();
