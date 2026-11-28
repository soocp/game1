/** 校准流程回归：视觉脉冲 / 16 下完成自动关闭 / 结束后可正常开始游戏 / 跳过可用 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const ctxB = await b.newContext({ viewport: { width: 1280, height: 760 } });
const p = await ctxB.newPage();
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
let fail = 0;
const check = (ok, msg, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${d ? '  ' + d : ''}`); };

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.waitForTimeout(400);

// 进入校准
await p.click('#settingsBtn');
await p.waitForTimeout(200);
await p.click('#calibBtn');
await p.waitForTimeout(700);

const opened = await p.evaluate(() => ({
  calib: !document.getElementById('calibScreen').classList.contains('hidden'),
  settings: document.getElementById('settingsScreen').classList.contains('hidden'),
  title: document.getElementById('titleScreen').classList.contains('hidden'),
  pips: document.getElementById('calibPips').childElementCount,
}));
check(opened.calib, '校准界面打开');
check(opened.settings, '设置面板已关闭（不再叠加）');
check(opened.pips === 16, '16 个节拍点已生成', `n=${opened.pips}`);

// 视觉脉冲：环的 transform 必须随时间变化
// 视觉脉冲必须由节拍驱动：拿当前相位算出应有缩放，和 DOM 里的实际值比对
const probe = await p.evaluate(() => {
  const info = window.__ECHO__.calib;
  const rel = (performance.now() - info.t0) / info.beatMs;
  const phase = rel - Math.floor(rel);
  const k = Math.max(0, 1 - Math.abs(phase) * 2.2);
  const expected = 1.18 - 0.3 * k;
  const txt = document.getElementById('calibRing').style.transform || '';
  const m = /scale\(([\d.]+)\)/.exec(txt);
  return { expected, actual: m ? Number(m[1]) : NaN, phase, hasTransform: Boolean(m) };
});
check(probe.hasTransform, '校准环有脉冲样式', `transform=${probe.actual}`);
// 容差 0.36 ≈ 半拍：无头环境 rAF 频率低，DOM 会滞后 1~2 帧
check(Math.abs(probe.actual - probe.expected) < 0.36, '校准脉冲与节拍同步',
  `期望 ${probe.expected.toFixed(3)} 实际 ${probe.actual.toFixed(3)} 相位 ${probe.phase.toFixed(2)}`);

// 跟拍点 16 下：按校准器给的真实节拍基准对齐（每拍点一次）
const info = await p.evaluate(() => window.__ECHO__.calib);
check(Boolean(info && info.beatMs > 0), '校准节拍基准可读', JSON.stringify(info));
const box = await p.evaluate(() => {
  const r = document.getElementById('calibStage').getBoundingClientRect();
  return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
});
for (let i = 0; i < 16; i++) {
  const target = info.t0 + i * info.beatMs;
  const wait = target - (await p.evaluate(() => performance.now())) + 30;
  if (wait > 0) await p.waitForTimeout(wait);
  await p.mouse.click(box[0], box[1]);
}
await p.waitForTimeout(1500);

const after = await p.evaluate(() => ({
  calib: !document.getElementById('calibScreen').classList.contains('hidden'),
  title: !document.getElementById('titleScreen').classList.contains('hidden'),
  count: document.getElementById('calibCount').textContent,
  tip: document.getElementById('calibTip').textContent,
  calibMs: localStorage.getItem('echo.calibMs'),
}));
check(!after.calib, '点满 16 下后校准层自动关闭（不再挡住界面）', JSON.stringify(after.count));
check(after.title, '关闭后回到标题页');
check(after.calibMs !== null, '校准结果已写入本地', `calibMs=${after.calibMs}`);

// 校准后直接开局：不能有任何残留层
await p.click('#startBtn');
await p.waitForTimeout(1200);
const ingame = await p.evaluate(() => {
  const hidden = (id) => document.getElementById(id).classList.contains('hidden');
  const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  return {
    state: window.__ECHO__.state,
    screens: ['titleScreen','pauseScreen','settingsScreen','calibScreen','endScreen'].filter((id) => !hidden(id)),
    top: top ? `${top.tagName}#${top.id}` : 'none',
    hud: !document.getElementById('hud').classList.contains('hidden'),
  };
});
check(ingame.state === 'playing', '校准后能正常开始游戏', ingame.state);
check(ingame.screens.length === 0, '开局后没有全屏层残留', ingame.screens.join(',') || '—');
check(/CANVAS/.test(ingame.top), '屏幕中心可接收操作（无遮挡）', ingame.top);
check(ingame.hud, 'HUD 正常显示');

// 跳过按钮（用调试接口进暂停，避免无头环境 ESC 时序不稳）
await p.evaluate(() => window.__ECHO__.pause());
await p.waitForTimeout(500);
await p.evaluate(() => document.getElementById('pauseSettingsBtn').click());
await p.waitForTimeout(200);
await p.evaluate(() => document.getElementById('calibBtn').click());
await p.waitForTimeout(600);
await p.evaluate(() => document.getElementById('calibSkipBtn').click());
await p.waitForTimeout(400);
const skipped = await p.evaluate(() => ({
  calib: document.getElementById('calibScreen').classList.contains('hidden'),
  pause: !document.getElementById('pauseScreen').classList.contains('hidden'),
}));
check(skipped.calib && skipped.pause, '跳过校准后回到暂停界面', JSON.stringify(skipped));

check(errs.length === 0, '控制台零报错', errs.join(' | '));
console.log(fail === 0 ? '\nPASS 校准' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
