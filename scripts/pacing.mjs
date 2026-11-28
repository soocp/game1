/**
 * pacing —— 关卡节奏实测：每间房"最快多久能清完"（极限操作的地板值）
 * 用法：node scripts/pacing.mjs
 * 说明：用 killAll 模拟"一枪不空"，因此得到的是理论最短时间；
 *       真人会慢 1.5~2 倍，用来判断总流程是否超过 10 分钟。
 */
import { chromium } from 'playwright-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
await page.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await page.waitForTimeout(400);
await page.click('#startBtn');
await page.waitForTimeout(600);

const COMBAT = [1, 3, 4, 5, 7, 9, 10, 11, 12];
let total = 0;
const rows = [];
for (const idx of COMBAT) {
  await page.evaluate((i) => window.__ECHO__.jump(i), idx);
  await page.waitForTimeout(500);
  const t0 = Date.now();
  let cleared = false;
  const title = await page.evaluate(() => document.getElementById('room-title')?.textContent ?? '');
  for (let i = 0; i < 240; i++) {
    const st = await page.evaluate(() => {
      window.__ECHO__.killAll();
      return { cleared: window.__ECHO__.cleared, players: window.__ECHO__.enemies };
    });
    if (st.cleared) { cleared = true; break; }
    await page.waitForTimeout(250);
  }
  const sec = (Date.now() - t0) / 1000;
  total += sec;
  rows.push({ idx, title, sec: +sec.toFixed(1), cleared });
  console.log(`${cleared ? 'OK ' : 'NG '} [${idx}] ${title}  ${sec.toFixed(1)}s`);
}
console.log(`\n战斗房合计 ${total.toFixed(1)}s（约 ${(total / 60).toFixed(1)} 分钟，极限操作地板值）`);
if (errs.length) console.log(errs.join('\n'));
await browser.close();
