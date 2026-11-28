import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--force-device-scale-factor=1'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#settingsBtn');
await p.waitForTimeout(200);
await p.click('#calibBtn');
await p.waitForTimeout(900);
const info = await p.evaluate(() => window.__ECHO__.calib);
const box = await p.evaluate(() => {
  const r = document.getElementById('calibStage').getBoundingClientRect();
  return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
});
// 点 6 下，留出可见的进度
for (let i = 0; i < 6; i++) {
  const target = info.t0 + i * info.beatMs;
  const wait = target - (await p.evaluate(() => performance.now())) + 30;
  if (wait > 0) await p.waitForTimeout(wait);
  await p.mouse.click(box[0], box[1]);
}
// 停在拍点上截图（环最大最亮）
const nextBeat = info.t0 + 6 * info.beatMs;
const w = nextBeat - (await p.evaluate(() => performance.now())) - 20;
if (w > 0) await p.waitForTimeout(w);
await p.screenshot({ path: '_verify/calib.png' });
console.log('ok');
await b.close();
