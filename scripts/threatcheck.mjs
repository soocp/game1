/**
 * 危险提示回归：站在弹道 / 站在天基圈 → 屏幕边缘警示（非文字），且不遮挡中心视野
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
const E = (fn, arg) => p.evaluate(fn, arg);

const threatState = () => E(() => {
  const el = document.getElementById('threat');
  const cs = getComputedStyle(el);
  const before = getComputedStyle(el, '::before');
  return {
    on: el.classList.contains('on'),
    level: Number(cs.getPropertyValue('--threat')) || 0,
    pulse: cs.getPropertyValue('--pulse').trim(),
    left: Number(cs.getPropertyValue('--left')) || 0,
    right: Number(cs.getPropertyValue('--right')) || 0,
    crosshair: document.getElementById('crosshair').classList.contains('threat'),
    opacity: Number(cs.opacity),
    bg: cs.backgroundColor,
    beforeBg: before.backgroundColor,
    // 中心视野遮挡检查：元素本身是否铺了可见底色
    pointerEvents: cs.pointerEvents,
  };
});

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(800);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(6500);

// ---------- A. 站在弹道上 ----------
await E(() => window.__ECHO__.onlyEnemy('E1'));
await E(() => window.__ECHO__.aim(0));
await E(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(160);
const t1 = await threatState();
check(t1.on && t1.level > 0.3, '站在弹道预测线上 → 触发危险提示', `level=${t1.level}`);
check(t1.crosshair, '准星切到危险态（变色 + 收环）');
check(t1.opacity > 0.5, '危险层实际可见', `opacity=${t1.opacity}`);
check(/0\.\d+s/.test(t1.pulse), '脉冲节奏随危险变化', `pulse=${t1.pulse}`);

// ---------- B. 视野遮挡检查 ----------
check(t1.bg === 'rgba(0, 0, 0, 0)', '危险层本身没有铺底色（不盖画面）', t1.bg);
check(t1.beforeBg === 'rgba(0, 0, 0, 0)', '只画边缘阴影，中心无填充', t1.beforeBg);
const centerTop = await E(() => {
  const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  return el ? `${el.tagName}#${el.id}` : 'none';
});
check(/CANVAS/.test(centerTop), '屏幕中心仍是游戏画面（无元素遮挡）', centerTop);

// ---------- C. 走出弹道 → 提示消失 ----------
await E(() => window.__ECHO__.teleport(11, 11));
await p.waitForTimeout(420);
const t2 = await threatState();
check(!t2.on, '离开弹道后提示自动消失', `on=${t2.on}`);

// ---------- D. 站在天基光圈里 ----------
await E(() => window.__ECHO__.teleport(0, -2));
await E(() => window.__ECHO__.onlyEnemy('E4'));
await E(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(220);
const t3 = await threatState();
check(t3.on && t3.level > 0.3, '站在天基光线预测圈里 → 触发危险提示', `level=${t3.level}`);

// ---------- E. 圈外 → 熄灭 ----------
await E(() => window.__ECHO__.teleport(-11, 11));
await p.waitForTimeout(420);
const t4 = await threatState();
check(!t4.on, '走出光圈后提示消失', `on=${t4.on}`);

console.log(fail === 0 ? '\nPASS 危险提示' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
