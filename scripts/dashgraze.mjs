/**
 * 闪避 / 擦弹（东方式） / 光束可见性 / 红球散射角 / 粉球光晕 回归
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

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(800);
await p.evaluate(() => window.__ECHO__.jump(1));
await p.waitForTimeout(7000);
await p.evaluate(() => window.__ECHO__.setAutoAttack(false));

// ---------- A. 红球散射角更集中 ----------
await E(() => window.__ECHO__.onlyEnemy('E2'));
await E(() => window.__ECHO__.forceAttack());
const spread = await E(() => window.__ECHO__.lastSpread);
check(spread.length === 3, '红球 3 发', JSON.stringify(spread));
check(
  spread.every((a, i) => Math.abs(a - [-0.07, 0, 0.07][i]) < 1e-3),
  '红球散射角收紧到 ±0.07rad（原来 ±0.18）',
  JSON.stringify(spread),
);

// ---------- B. 粉球光晕有贴图（不是实心方块） ----------
await E(() => window.__ECHO__.onlyEnemy('E3'));
await E(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(120);
const vis = await E(() => window.__ECHO__.orbVisual());
check(vis.count > 0, '粉球已发射', JSON.stringify(vis));
check(vis.haloHasMap === true, '粉球光晕带贴图（不会渲染成方块）', `scale=${vis.haloScale}`);

// ---------- C. 天基光束：双面材质 + 落地时可见 ----------
await E(() => window.__ECHO__.onlyEnemy('E4'));
const st0 = await E(() => window.__ECHO__.strikes);
const tp = await E(() => [window.__ECHO__.player.x, window.__ECHO__.player.z, window.__ECHO__.strikes]);
await E(() => window.__ECHO__.forceAttack());
// 等落地（前摇 2 拍 = 1s），落地瞬间抓场景
let beamInfo = null;
for (let i = 0; i < 40; i++) {
  await p.waitForTimeout(60);
  const fired = await E(() => window.__ECHO__.strikes);
  if (fired > st0) {
    const dump = await E(() => window.__ECHO__.sceneDump([window.__ECHO__.player.x, 3, window.__ECHO__.player.z], 5));
    beamInfo = dump.filter((o) => o.geo === 'PlaneGeometry');
    break;
  }
}
void tp;
check(Boolean(beamInfo && beamInfo.length >= 2), '天基落地时有十字光柱面片', `n=${beamInfo?.length}`);
check(
  Boolean(beamInfo && beamInfo.every((o) => o.side === 2)),
  '光柱是双面材质（任何角度都看得见）',
  JSON.stringify(beamInfo?.map((o) => o.side)),
);
check(
  Boolean(beamInfo && beamInfo.some((o) => o.opacity > 0.3)),
  '光柱不透明度够（不是"没有光束"）',
  JSON.stringify(beamInfo?.map((o) => o.opacity)),
);

// 第一人称读法：屏幕上的光柱闪光必须真的亮起来
let flashPeak = 0;
for (let i = 0; i < 30; i++) {
  const op = await E(() => Number(getComputedStyle(document.getElementById('beamFlash')).opacity));
  flashPeak = Math.max(flashPeak, op);
  if (op > 0.6) break;
  await p.waitForTimeout(20);
}
check(flashPeak > 0.6, '玩家被光柱罩住时屏幕有光柱闪光', `峰值 ${flashPeak.toFixed(2)}`);

// ---------- D. 冲刺闪避：无敌帧吃掉一发 → 加分加血 ----------
await E(() => window.__ECHO__.jump(0));
await p.waitForTimeout(600);
await E(() => window.__ECHO__.hurt(60));
const beforeD = await E(() => ({ hp: window.__ECHO__.player.hp, score: window.__ECHO__.stats.score, dodges: window.__ECHO__.dodges }));
await E(() => window.__ECHO__.jump(1));
await p.waitForTimeout(6500);
await E(() => { window.__ECHO__.setAutoAttack(false); window.__ECHO__.onlyEnemy('E1'); });
await E(() => window.__ECHO__.grantInvuln(3));
await E(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(1400);
const afterD = await E(() => ({ hp: window.__ECHO__.player.hp, score: window.__ECHO__.stats.score, dodges: window.__ECHO__.dodges }));
check(afterD.dodges > beforeD.dodges, '冲刺无敌挡下激光 → 记一次闪避', `${beforeD.dodges} → ${afterD.dodges}`);
check(afterD.score > beforeD.score, '闪避加分', `+${afterD.score - beforeD.score}`);
check(afterD.hp > beforeD.hp, '闪避回血', `${beforeD.hp} → ${afterD.hp}`);

// ---------- E. 擦弹：站到弹道旁边 0.8m 吃过路弹 ----------
const g0 = await E(() => window.__ECHO__.grazes);
const pos = await E(() => ({ x: window.__ECHO__.player.x, z: window.__ECHO__.player.z }));
await E(() => { window.__ECHO__.onlyEnemy('E1'); window.__ECHO__.aim(0); });
await E(() => window.__ECHO__.forceAttack());
// 光束瞄准的是开火时刻的站位；开火后立刻侧移 0.8m，让弹道擦身
await E((z) => window.__ECHO__.teleport(0.8, z), pos.z);
await p.waitForTimeout(1500);
const g1 = await E(() => window.__ECHO__.grazes);
check(g1 > g0, '弹道擦身而过记一次擦弹', `${g0} → ${g1}`);
const grazeTxt = await E(() => document.getElementById('grazeCount').textContent);
check(/GRAZE/.test(grazeTxt || ''), 'HUD 显示擦弹计数', JSON.stringify(grazeTxt));

console.log(fail === 0 ? '\nPASS 闪避/擦弹' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
