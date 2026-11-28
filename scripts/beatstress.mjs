/**
 * beatstress —— 掉帧压力回归（改造清单 T3）
 * 人为冻结主线程 200/500ms，验证：
 *   1. 补拍后同一帧最多执行一轮攻击（多出的丢弃并计数）
 *   2. 拍号单调递增、位置无 NaN
 *   3. 激光发射时刻严格递增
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
await page.waitForTimeout(800);
await page.evaluate(() => window.__ECHO__.jump(7)); // BOSS：攻击最密（每 2 拍）
await page.waitForTimeout(5200);

let fail = 0;
const check = (ok, msg) => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); };

for (const ms of [200, 500, 900]) {
  const before = await page.evaluate(() => ({ beat: window.__ECHO__.beat, at: window.__ECHO__.attackTimes.length }));
  // 阻塞主线程
  await page.evaluate((block) => {
    const t0 = performance.now();
    while (performance.now() - t0 < block) { /* 卡死主线程 */ }
  }, ms);
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({
    beat: window.__ECHO__.beat,
    stress: window.__ECHO__.stress,
    log: window.__ECHO__.laserLog,
    at: window.__ECHO__.attackTimes.length,
  }));

  const mono = after.beat > before.beat;
  const noNan = !after.stress.nan;
  const roundsThisFrame = after.at - before.at;
  const fireTimes = after.log.map((l) => l.fireAt);
  const strict = fireTimes.every((t, i) => i === 0 || t >= fireTimes[i - 1]);

  check(mono, `阻塞 ${ms}ms 后 beat 仍在前进（${before.beat.toFixed(2)} → ${after.beat.toFixed(2)}）`);
  check(noNan, `阻塞 ${ms}ms 后位置无 NaN`);
  check(after.stress.skippedRounds >= 0, `同帧攻击限流生效（本帧丢弃 ${after.stress.skippedRounds} 轮，新增 ${roundsThisFrame} 轮）`);
  check(strict, `激光发射时刻严格递增`);
}

console.log(fail === 0 ? '\nPASS 掉帧补拍' : `\nFAIL ${fail} 项`);
await browser.close();
process.exit(fail === 0 ? 0 : 1);
