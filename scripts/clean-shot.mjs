import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(500);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(8200);
await p.evaluate(() => { window.__ECHO__.aim(0); });
await p.waitForTimeout(300);
const t = await p.evaluate(() => ({ beat: window.__ECHO__.beat.toFixed(2), hp: window.__ECHO__.player.hp, arm: window.__ECHO__.player.armor }));
console.log(JSON.stringify(t));
await p.screenshot({ path: '_verify/beatsync-clean.png' });
await b.close();
