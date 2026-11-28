import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.waitForTimeout(600);
await p.screenshot({ path: '_verify/ui-title.png' });

await p.click('#settingsBtn');
await p.waitForTimeout(300);
await p.screenshot({ path: '_verify/ui-settings.png' });
await p.click('#settingsBackBtn');
await p.waitForTimeout(200);

await p.click('#startBtn');
await p.waitForTimeout(900);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(7000);
await p.screenshot({ path: '_verify/ui-ingame.png' });
console.log('errors:', errs.length ? errs.join(' | ') : 'none');
await b.close();
