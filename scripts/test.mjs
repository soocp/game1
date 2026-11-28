import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
await page.goto('http://127.0.0.1:5274/tests.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__TEST__, null, { timeout: 15000 }).catch(()=>{});
const res = await page.evaluate(() => window.__TEST__ ?? { pass: -1, fail: -1, out: ['NO RESULT'] });
console.log(`RESULT: ${res.pass} passed, ${res.fail} failed`);
console.log(res.out.join('\n'));
if (errs.length) console.log(errs.join('\n'));
await browser.close();
