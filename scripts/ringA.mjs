import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(400);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(7600);
await p.evaluate(() => window.__ECHO__.aim(0));
// 抓拍点相位：等到 beat 相位接近 0.95（环收到最小）
for (let i=0;i<120;i++){ const ph = await p.evaluate(()=>window.__ECHO__.beat % 1); if (ph > 0.9) break; await p.waitForTimeout(20); }
await p.screenshot({ path: '_verify/ring-A.png' });
console.log('ok', await p.evaluate(()=>window.__ECHO__.beat.toFixed(2)));
await b.close();
