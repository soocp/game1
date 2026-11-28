/** 开局音乐：不从曲头开始、长淡入、下次接着放 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 760 } });
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
let fail = 0;
const check = (ok, msg, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${d ? '  ' + d : ''}`); };

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.evaluate(() => sessionStorage.clear());
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForFunction(() => Boolean(window.__ECHO__.timing.music), null, { timeout: 20000 });
await p.waitForTimeout(400);

const t1 = await p.evaluate(() => window.__ECHO__.timing);
const m1 = t1.music;
check(Boolean(m1), '读到音乐起点', JSON.stringify(m1));
check(m1.offsetSec > 15, '开局不从曲头（跳过 16s 安静引子）', `起点 ${m1.offsetSec.toFixed(2)}s`);
const barSec = (4 * 60) / t1.bpm;
const rel = (m1.offsetSec - 0.04) / barSec;
check(Math.abs(rel - Math.round(rel)) * barSec < 0.001, '起点对齐小节', `${m1.offsetSec}s / bar ${barSec.toFixed(3)}s`);
check((m1.fadeIn ?? 0) >= 1.6, '长淡入（不突兀）', `fadeIn=${m1.fadeIn}`);

// 播几秒后应该记录位置
await p.waitForTimeout(3200);
const saved = await p.evaluate(() => {
  const k = Object.keys(sessionStorage).find((x) => x.startsWith('echo.musicAt:'));
  return k ? Number(sessionStorage.getItem(k)) : 0;
});
check(saved > 16, '播放位置已记录', `musicAt=${saved}`);

// 重开一局：应接着上次的位置，而不是回到固定起点
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForFunction(() => Boolean(window.__ECHO__.timing.music), null, { timeout: 20000 });
await p.waitForTimeout(400);
const m2 = (await p.evaluate(() => window.__ECHO__.timing)).music;
check(m2.offsetSec !== m1.offsetSec, '重开从上次位置继续（不是固定起点）',
  `${m1.offsetSec.toFixed(2)} → ${m2.offsetSec.toFixed(2)}`);
const rel2 = (m2.offsetSec - 0.04) / barSec;
check(Math.abs(rel2 - Math.round(rel2)) * barSec < 0.001, '接续位置仍对齐小节', `${m2.offsetSec}s`);

check(errs.length === 0, '控制台零报错', errs.join(' | '));
console.log(fail === 0 ? '\nPASS 开局音乐' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
