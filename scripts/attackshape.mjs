/**
 * 攻击形态回归：白球单发 / 红球三发散射 / 蓝球粉球 / 紫球天基 + 全场只有圆球
 */
import { chromium } from 'playwright-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({
  executablePath: EDGE,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
p.on('pageerror', (e) => console.log('ERR', e.message));

let fail = 0;
const check = (ok, msg, d = '') => {
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${d ? '  ' + d : ''}`);
};

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(800);
await p.evaluate(() => window.__ECHO__.jump(1));
await p.waitForTimeout(7000);
await p.evaluate(() => window.__ECHO__.setAutoAttack(false));

const beams = () => p.evaluate(() => window.__ECHO__.beams);

// ---------- A. 白球：单发 ----------
await p.evaluate(() => window.__ECHO__.onlyEnemy('E1'));
const b0 = await beams();
await p.evaluate(() => window.__ECHO__.forceAttack());
const b1 = await beams();
check(b1 - b0 === 1, '白球打单发激光', `本次 ${b1 - b0} 束`);

// ---------- B. 红球：三发散射 ----------
await p.evaluate(() => window.__ECHO__.onlyEnemy('E2'));
const b2 = await beams();
await p.evaluate(() => window.__ECHO__.forceAttack());
const b3 = await beams();
check(b3 - b2 === 3, '红球打三发散射', `本次 ${b3 - b2} 束`);

// ---------- C. 蓝球：只吐粉球，不发激光 ----------
await p.evaluate(() => window.__ECHO__.onlyEnemy('E3'));
const b4 = await beams();
const orb0 = await p.evaluate(() => window.__ECHO__.projectiles);
await p.evaluate(() => window.__ECHO__.forceAttack());
const b5 = await beams();
const orb1 = await p.evaluate(() => window.__ECHO__.projectiles);
check(b5 === b4, '蓝球不发激光', `beams ${b4}→${b5}`);
check(orb1 > orb0, '蓝球吐粉色小球', `orb ${orb0}→${orb1}`);

// ---------- D. 紫球：只放天基光线 ----------
await p.evaluate(() => window.__ECHO__.onlyEnemy('E4'));
const b6 = await beams();
const st0 = await p.evaluate(() => window.__ECHO__.strikeCount);
await p.evaluate(() => window.__ECHO__.forceAttack());
const b7 = await beams();
const st1 = await p.evaluate(() => window.__ECHO__.strikeCount);
check(b7 === b6, '紫球不放激光', `beams ${b6}→${b7}`);
check(st1 > st0, '紫球放天基光线', `圈数 ${st0}→${st1}`);

// ---------- E. 全场只有圆球（没有方块） ----------
await p.evaluate(() => { window.__ECHO__.jump(7); window.__ECHO__.grantInvuln(90); });
// BOSS 第一个刷怪点在 roomBeat0+8：换曲/预卷都会把 beat 推后，固定等 11s 会抖
await p.waitForFunction(() => window.__ECHO__.enemies > 0, null, { timeout: 30000 }).catch(() => {});
await p.waitForTimeout(400);
const shapes = await p.evaluate(() => window.__ECHO__.enemyShapes());
const boxes = shapes.filter((s) => /Box/i.test(s.geo));
const kinds = [...new Set(shapes.map((s) => s.geo))];
check(shapes.length > 0, 'BOSS 房有敌人', `${shapes.length} 只`);
check(boxes.length === 0, '场上没有方块几何体', boxes.map((s) => `${s.id}:${s.geo}`).join(',') || '—');
check(kinds.length === 1, '所有敌人使用同一种圆球几何', kinds.join(','));

console.log(fail === 0 ? '\nPASS 攻击形态' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
