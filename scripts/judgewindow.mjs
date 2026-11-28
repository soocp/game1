/**
 * judgewindow —— 时间判定回归（改造清单 T2）
 * 用受控偏移注入开枪，验证四档时间窗在实际代码路径上生效。
 */
import { chromium } from 'playwright-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.env.ECHO_URL || 'http://127.0.0.1:5274/?fresh=1';

const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.__ECHO__), null, { timeout: 20000 });
await page.click('#startBtn');
await page.waitForTimeout(900);
await page.evaluate(() => window.__ECHO__.jump(1));
await page.waitForTimeout(5600); // 等第一只怪
await page.evaluate(() => window.__ECHO__.spawnAll());

let fail = 0;

/**
 * 网格决定可测范围：dt 只能落在 ±半格内，超出会混叠到相邻格点。
 *   8 分网格 @120BPM：格 250ms，半格 125ms → Good 上限 112.5ms
 *   16 分网格 @120BPM：格 125ms，半格 62.5ms → Good 上限 56.25ms（清单已知：16 分几乎总是收紧）
 */
const CASES = {
  2: [
    { offset: 0, expect: 'Perfect' },
    { offset: -30, expect: 'Perfect' },
    { offset: 40, expect: 'Perfect' },
    { offset: 60, expect: 'Great' },
    { offset: -60, expect: 'Great' },
    { offset: 110, expect: 'Good' },
    { offset: -110, expect: 'Good' }, // 早/晚对称
    { offset: 124, expect: 'Miss' },
    { offset: -61, expect: 'Great' },
  ],
  4: [
    { offset: 0, expect: 'Perfect' },
    { offset: 30, expect: 'Perfect' },
    { offset: -30, expect: 'Perfect' },
    { offset: -40, expect: 'Perfect' }, // 对称窗口后 -40ms 仍是 Perfect
    { offset: 50, expect: 'Great' },
    { offset: -50, expect: 'Great' },
    { offset: 61, expect: 'Miss' },
  ],
};

for (const grid of [2, 4]) {
  await page.evaluate((g) => { window.__ECHO__.setGrid(g); window.__ECHO__.godEnemies(); }, grid);
  console.log(`--- grid ${grid === 2 ? '8分音符（半格125ms）' : '16分音符（半格62.5ms）'} ---`);
  for (const c of CASES[grid]) {
    // 进到下一个格点，否则会被"同一格点只能算一枪"判重复
    await page.waitForTimeout(300);
    await page.evaluate(() => { window.__ECHO__.ensureTarget(); window.__ECHO__.godEnemies(); });
    const r = await page.evaluate((o) => window.__ECHO__.probeShot(o), c.offset);
    const ok = r && r.tier === c.expect;
    if (!ok) fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${String(c.offset).padStart(4)}ms → ${r ? r.tier : 'null'} (偏差 ${r ? r.dtMs.toFixed(1) : '-'}ms，期望 ${c.expect})`);
  }
}

// 同一格点连开两枪：都要能命中（连点不再判罚）
await page.evaluate(() => { window.__ECHO__.setGrid(2); window.__ECHO__.ensureTarget(); window.__ECHO__.godEnemies(); });
const first = await page.evaluate(() => window.__ECHO__.probeShot(0));
await page.evaluate(() => { window.__ECHO__.ensureTarget(); window.__ECHO__.godEnemies(); });
const second = await page.evaluate(() => window.__ECHO__.probeShot(0));
const both = first && second && first.tier === 'Perfect' && second.tier === 'Perfect';
if (!both) fail++;
console.log(`${both ? 'PASS' : 'FAIL'}  同一格点连开两枪都能命中（不再判重复）`);

console.log(fail === 0 ? '\nPASS 判定时间窗' : `\nFAIL ${fail} 项`);
await browser.close();
process.exit(fail === 0 ? 0 : 1);
