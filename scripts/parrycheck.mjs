/** 格挡回归：右键挥剑 / 挡下激光不掉血 / 反弹击碎最近的怪 / 3s 冷却与冷却条 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
let fail = 0;
const check = (ok, msg, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${d ? '  ' + d : ''}`); };

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(800);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(3500);
await p.evaluate(() => window.__ECHO__.spawnAll());
await p.waitForTimeout(800);

// ---------- 冷却初始可用 ----------
check((await p.evaluate(() => window.__ECHO__.parryCd)) <= 0.05, '初始格挡可用');

// ---------- 挡下一道激光 ----------
// 先把唯一那只怪摆好，再取基线：否则 enemies 基线是 0，"变少"永远不成立
await p.evaluate(() => { window.__ECHO__.onlyEnemy('E1'); window.__ECHO__.aim(0); });
const before = await p.evaluate(() => ({
  hp: window.__ECHO__.player.hp + window.__ECHO__.player.armor,
  enemies: window.__ECHO__.enemies,
  parries: window.__ECHO__.parries,
}));
await p.evaluate(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(330);                       // 激光 0.5s 后到，提前一点挥剑
const swung = await p.evaluate(() => window.__ECHO__.parryNow());
check(swung === true, '右键挥剑成功');
await p.waitForTimeout(700);

const after = await p.evaluate(() => ({
  hp: window.__ECHO__.player.hp + window.__ECHO__.player.armor,
  enemies: window.__ECHO__.enemies,
  parries: window.__ECHO__.parries,
  cd: window.__ECHO__.parryCd,
}));
check(after.parries > before.parries, '记录到一次格挡', `${before.parries} → ${after.parries}`);
check(after.hp >= before.hp - 0.5, '格挡后不掉血', `${before.hp.toFixed(0)} → ${after.hp.toFixed(0)}`);
check(after.enemies < before.enemies, '反弹击碎最近的怪', `${before.enemies} → ${after.enemies}`);
check(after.cd > 0.5, '进入 3s 冷却', `剩余比例 ${after.cd.toFixed(2)}`);

// ---------- 冷却中不能连挥 ----------
const again = await p.evaluate(() => window.__ECHO__.parryNow());
check(again === false, '冷却中无法再次格挡');

// ---------- 冷却条同步 ----------
const bar = await p.evaluate(() => ({
  inline: document.getElementById('parryBarFill').style.transform,
  cd: window.__ECHO__.parryCd,
}));
const m = /scaleX\(([\d.]+)\)/.exec(bar.inline || '');
const shown = m ? Number(m[1]) : -1;
check(Math.abs(shown - (1 - bar.cd)) < 0.12, '冷却条与格挡冷却同步', `bar=${shown} cd=${bar.cd.toFixed(2)}`);

// ---------- 3 秒后可再用 ----------
// 轮询等冷却走完（无头环境帧率低，按 wall-clock 等不一定够）
let cdNow = 1;
for (let i = 0; i < 60; i++) {
  await p.waitForTimeout(250);
  cdNow = await p.evaluate(() => window.__ECHO__.parryCd);
  // 必须等到底：0.02 的余量会让 tryParry 仍然拒绝
  if (cdNow <= 0.001) break;
}
const ready = await p.evaluate(() => window.__ECHO__.parryNow());
check(ready === true, '3 秒后冷却结束可再格挡', `等待后 cd=${cdNow.toFixed(2)}`);

check(errs.length === 0, '控制台零报错', errs.join(' | '));
console.log(fail === 0 ? '\nPASS 格挡' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
