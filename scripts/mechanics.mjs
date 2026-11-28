/** 三件新机制：天基冷却/前摇、冲刺无敌、蓝球粉球 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
p.on('pageerror', e => console.log('ERR', e.message));
let fail = 0;
const check = (ok, msg, d='') => { if (!ok) fail++; console.log(`${ok?'PASS':'FAIL'}  ${msg}${d?'  '+d:''}`); };

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(700);

// ---------- A. 紫怪天基：首发无冷却、前摇 2 拍、之后 10s ----------
await p.evaluate(() => { window.__ECHO__.jump(5); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(9000);

await p.evaluate(() => window.__ECHO__.forceAttack());
const s0 = await p.evaluate(() => window.__ECHO__.strikes);
const c0 = await p.evaluate(() => window.__ECHO__.strikeCount);
check(c0 > 0, '第一发天基无冷却（立刻起圈）', `圈数=${c0} 已落地=${s0}`);

await p.waitForTimeout(350);
const midStrikes = await p.evaluate(() => window.__ECHO__.strikes);
const midCircles = await p.evaluate(() => window.__ECHO__.strikeCount);
check(midCircles > 0, '预警圈已出现', `圈数=${midCircles}`);
check(midStrikes === s0, '前摇未结束前不落地（>0.35s）', `落地 ${midStrikes}`);

await p.waitForTimeout(1000);
const s1 = await p.evaluate(() => window.__ECHO__.strikes);
check(s1 > s0, '约 1 秒（2 拍）后落地', `${s0} → ${s1}`);

// 冷却：马上再打不该再放
await p.evaluate(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(1300);
const s2 = await p.evaluate(() => window.__ECHO__.strikes);
check(s2 === s1, '冷却中不会重复释放', `落地仍为 ${s2}`);

await p.waitForTimeout(10500);
await p.evaluate(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(1300);
const s3 = await p.evaluate(() => window.__ECHO__.strikes);
check(s3 > s2, '10 秒后可再次释放', `${s2} → ${s3}`);

// ---------- B. 冲刺无敌帧 ----------
await p.evaluate(() => window.__ECHO__.jump(0));
await p.waitForTimeout(600);
const a0 = await p.evaluate(() => window.__ECHO__.player);
await p.evaluate(() => window.__ECHO__.hurt(40));
await p.waitForTimeout(120);
const a1 = await p.evaluate(() => window.__ECHO__.player);
check((a1.hp + a1.armor) < (a0.hp + a0.armor), '普通受伤会掉血', `${a0.hp}/${a0.armor} → ${a1.hp}/${a1.armor}`);

await p.evaluate(() => window.__ECHO__.dashNow());
const inv = await p.evaluate(() => window.__ECHO__.player);
await p.evaluate(() => window.__ECHO__.hurt(60));
await p.waitForTimeout(120);
const a2 = await p.evaluate(() => window.__ECHO__.player);
check((a2.hp + a2.armor) === (a1.hp + a1.armor), '冲刺无敌帧内免伤', `无敌=${JSON.stringify(inv)} ${a2.hp}/${a2.armor}`);

// ---------- C. 蓝球吐粉球 ----------
await p.evaluate(() => { window.__ECHO__.jump(4); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(9000);
const pts0 = await p.evaluate(() => window.__ECHO__.enemyPoints());
await p.evaluate(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(300);
const afterFire = await p.evaluate(() => ({
  orbs: window.__ECHO__.projectiles,
  pts: window.__ECHO__.enemyPoints(),
  beams: window.__ECHO__.beams,
}));
check(afterFire.beams === 0, '蓝球不再发激光', `beams=${afterFire.beams}`);
check(afterFire.orbs > 0, '蓝球吐出粉色小球', `orb=${afterFire.orbs}`);
const ptsBefore = pts0.find((x) => x.id === 'E3')?.points ?? 0;
const ptsAfter = afterFire.pts.find((x) => x.id === 'E3')?.points ?? 0;
check(ptsAfter < ptsBefore, '发射后自己减 1', `${ptsBefore} → ${ptsAfter}`);

// 小球可被打碎（立刻打，别等它撞人自毁）
const orbBefore = await p.evaluate(() => window.__ECHO__.projectiles);
const shot = await p.evaluate(() => window.__ECHO__.shootProjectile());
const orb2 = await p.evaluate(() => window.__ECHO__.projectiles);
check(shot && orb2 === orbBefore - 1, '小球可被子弹打碎', `打碎=${shot} ${orbBefore} → ${orb2}`);

// 再来一颗，站着不动会被撞
await p.evaluate(() => { window.__ECHO__.ensureTarget(); window.__ECHO__.forceAttack(); });
const hpA = await p.evaluate(() => window.__ECHO__.player);
await p.waitForTimeout(5000);
const hpB = await p.evaluate(() => window.__ECHO__.player);
const hits = await p.evaluate(() => window.__ECHO__.projectileHits);
check(hits > 0 || (hpB.hp + hpB.armor) < (hpA.hp + hpA.armor), '粉球撞到玩家造成伤害',
  `hits=${hits} ${(hpA.hp + hpA.armor).toFixed(0)} → ${(hpB.hp + hpB.armor).toFixed(0)}`);

console.log(fail === 0 ? '\nPASS 新机制' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
