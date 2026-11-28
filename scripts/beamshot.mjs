import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(700);
await p.evaluate(() => { window.__ECHO__.jump(5); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(9000);
const st0 = await p.evaluate(() => window.__ECHO__.strikes);
await p.evaluate(() => window.__ECHO__.forceAttack());
// 精确等到落地
for (let i = 0; i < 200; i++) {
  if ((await p.evaluate(() => window.__ECHO__.strikes)) > st0) break;
  await p.waitForTimeout(10);
}
for (const [ms, name] of [[40, 'a'], [120, 'b'], [260, 'c']]) {
  await p.waitForTimeout(ms);
  const op = await p.evaluate(() => getComputedStyle(document.getElementById('beamFlash')).opacity);
  await p.screenshot({ path: `_verify/beam-${name}.png` });
  console.log(name, 'op=', op);
}
await b.close();
