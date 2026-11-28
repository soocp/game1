/** 打击感回归：清场顿帧 / 连击面板在右侧且随连击更新 */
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
await p.waitForTimeout(3000);

// ---------- 连击面板位置 ----------
const layout = await p.evaluate(() => {
  const r = document.getElementById('comboPanel').getBoundingClientRect();
  return { x: Math.round(r.x), w: Math.round(r.width), vw: innerWidth };
});
check(layout.x > layout.vw / 2, '连击面板在屏幕右半边', `x=${layout.x}/${layout.vw}`);

// ---------- 制造连击 ----------
await p.evaluate(() => window.__ECHO__.spawnAll());
await p.waitForTimeout(600);
let combos = [];
for (let i = 0; i < 3; i++) {
  const ok = await p.evaluate(() => {
    window.__ECHO__.ensureTarget();
    window.__ECHO__.godEnemies();
    return Boolean(window.__ECHO__.probeShot(0));
  });
  if (!ok) break;
  await p.waitForTimeout(420);
  combos.push(await p.evaluate(() => window.__ECHO__.combo));
}
const st = await p.evaluate(() => {
  const panel = document.getElementById('comboPanel');
  const bar = document.querySelector('#comboBar > i');
  return {
    on: panel.classList.contains('on'),
    num: document.getElementById('comboNum').textContent,
    mult: document.getElementById('comboMult').textContent,
    barScale: bar.style.transform,
    cls: panel.className,
  };
});
check(Number(st.num) >= 2, '连击数在面板上显示', `num=${st.num} 序列=${combos.join(',')}`);
check(st.on, '连击面板可见（2 连以上）', st.cls);
check(/scaleX\(0?\.\d+\)/.test(st.barScale || ''), '连击窗口条在走', st.barScale);
check(/×\d\.\d\d/.test(st.mult), '倍率显示', st.mult);

// ---------- 清场顿帧 ----------
// 换一间没清过的房，才能触发"清场"
await p.evaluate(() => { window.__ECHO__.jump(4); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(6500);
const before = await p.evaluate(() => window.__ECHO__.hitStop);
await p.evaluate(() => { window.__ECHO__.spawnAll(); window.__ECHO__.killAll(); });
await p.waitForTimeout(120);
const during = await p.evaluate(() => ({
  hitStop: window.__ECHO__.hitStop,
  clearFx: document.getElementById('clearFx').classList.contains('on'),
  cleared: window.__ECHO__.cleared,
}));
check(before === 0, '平时没有顿帧', `${before}`);
check(during.hitStop > 0.05, '清场触发时间停顿', `剩余 ${during.hitStop.toFixed(2)}s`);
check(during.clearFx, '清场有白闪/收紧特效');
await p.waitForTimeout(900);
const after = await p.evaluate(() => window.__ECHO__.hitStop);
check(after === 0, '顿帧会自动结束（不会卡住）', `${after}`);

check(errs.length === 0, '控制台零报错', errs.join(' | '));
console.log(fail === 0 ? '\nPASS 打击感' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
