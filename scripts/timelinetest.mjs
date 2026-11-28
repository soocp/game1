/** timelinetest —— 时间线：导入曲子 / 测速 / 卡点节点 / 谱面导出到游戏 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = []; p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
let fail = 0;
const check = (ok, name, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${d ? '  ' + d : ''}`); };

await p.goto('http://127.0.0.1:5274/editor.html', { waitUntil: 'networkidle' });
await p.evaluate(() => localStorage.clear());
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__EDITOR__), null, { timeout: 20000 });

// 等曲子解码 + 测速
await p.waitForFunction(() => /BPM/.test(document.getElementById('tlInfo').textContent || ''), null, { timeout: 60000 });
const song = await p.evaluate(() => {
  const t = window.__EDITOR__.__timeline;
  return { bpm: t.song.bpm, offset: t.song.offsetSec, dur: +t.song.duration.toFixed(1), name: t.song.name };
});
check(song.dur > 30, '曲子解码成功', JSON.stringify(song));
check(Math.abs(song.bpm - 130.83) < 1.5, '自动测速接近 130.83', `${song.bpm}`);
check(song.offset >= 0 && song.offset < 2, '首拍在合理范围', `${song.offset}`);

const box = await p.locator('#timeline').boundingBox();
const RULER = 22, LANE = 30;
// 攻击轨点两下、刷怪轨点两下（用不同 x 让节拍不同）
const clickLane = async (lane, dx) => {
  await p.mouse.click(box.x + dx, box.y + RULER + (lane === 'spawn' ? LANE / 2 : LANE * 1.5));
  await p.waitForTimeout(150);
};
await clickLane('spawn', 120);
await clickLane('spawn', 260);
await clickLane('attack', 200);
await clickLane('attack', 360);

const chart = await p.evaluate(() => {
  const st = window.__EDITOR__.state;
  const r = st.pack.rooms[st.room];
  return { chart: r.chart, mode: r.waveMode };
});
check(chart.mode === 'chart', '有节点后房间切到谱面模式', chart.mode);
check((chart.chart?.spawns ?? []).length === 2, '刷怪节点 2 个', JSON.stringify(chart.chart?.spawns));
check((chart.chart?.attacks ?? []).length === 2, '攻击节点 2 个', JSON.stringify(chart.chart?.attacks));
const onGrid = [...(chart.chart?.spawns ?? []), ...(chart.chart?.attacks ?? [])].every((n) => Math.abs(n.beat - Math.round(n.beat)) < 1e-6);
check(onGrid, '节点都落在整拍上');
check(chart.chart.endBeat % 4 === 0 && chart.chart.endBeat > 4, '谱面长度整小节', `${chart.chart.endBeat}`);

// 选一个刷怪节点，改敌人类型
await p.mouse.click(box.x + 120, box.y + RULER + LANE / 2);
await p.waitForTimeout(150);
await p.selectOption('#nodeEnemy', 'E3');
await p.waitForTimeout(200);
const enemy = await p.evaluate(() => {
  const st = window.__EDITOR__.state;
  return st.pack.rooms[st.room].chart.spawns[0].enemy;
});
check(enemy === 'E3', '选中节点能改敌人类型', enemy);

// 试玩：谱面进游戏
await p.click('#playBtn');
await p.waitForTimeout(300);
const stored = await p.evaluate(() => localStorage.getItem('echo.editor.pack') || '');
console.log('stored len', stored.length);
await import('node:fs').then((fs) => fs.writeFileSync('_verify/tlpack.json', stored));
await p.goto('http://127.0.0.1:5274/?fresh=1&map=local', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__), null, { timeout: 20000 });
await p.click('#startBtn');
await p.waitForFunction(() => Boolean(window.__ECHO__.timing.music), null, { timeout: 30000 });
await p.waitForTimeout(1500);
const g = await p.evaluate(() => ({ pack: window.__ECHO__.pack, track: window.__ECHO__.track, wave: window.__ECHO__.wave }));
check(g.track.bpm > 100, '游戏用了时间线里的曲子', JSON.stringify(g.track));
await p.waitForFunction(() => window.__ECHO__.enemies > 0, null, { timeout: 20000 }).catch(() => {});
const spawned = await p.evaluate(() => window.__ECHO__.spawnLog.slice());
check(spawned.length > 0, '谱面刷怪在游戏里触发', JSON.stringify(spawned.slice(0, 3)));
check(errs.length === 0, '零报错', errs.join(' | '));
await p.screenshot({ path: '_verify/timeline.png' });
console.log(fail === 0 ? '\nPASS 时间线' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
