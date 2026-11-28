/** 射速回归：连续开火不该被冷却卡成"一局一枪" */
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
await p.waitForTimeout(8000);
await p.evaluate(() => { window.__ECHO__.godEnemies(); window.__ECHO__.aim(0); });

const run = async (gap, n) => {
  let accepted = 0;
  for (let i = 0; i < n; i++) {
    const r = await p.evaluate((g) => window.__ECHO__.fireRaw(g), gap);
    if (r.ok) accepted++;
  }
  return accepted;
};

// 10ms 连点 200 次 = 2.0 秒，有效射速应接近 1/0.105 ≈ 9.5 发/秒 → 2 秒约 19 发
const aFast = await run(10, 200);
// 150ms 间隔慢于 105ms 冷却 → 10 发必须全通过
const aSlow = await run(150, 10);

const okFast = aFast >= 17 && aFast <= 21;
const okSlow = aSlow === 10;
console.log(`10ms 连点 2 秒 → 实际开火 ${aFast} 发（期望 17~21，即 ~9.5 发/秒）  ${okFast ? 'PASS' : 'FAIL'}`);
console.log(`150ms 间隔 10 次 → 通过 ${aSlow} 发（期望 10）   ${okSlow ? 'PASS' : 'FAIL'}`);
console.log(okFast && okSlow ? '\nPASS 射速正常' : '\nFAIL 射速异常');
await b.close();
process.exit(okFast && okSlow ? 0 : 1);
