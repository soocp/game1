/** editortest —— 地图编辑器：画方块 / 拉坡道 / 点刷怪 / 校验 / 试玩 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
const errs = []; p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
let fail = 0;
const check = (ok, name, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${d ? '  ' + d : ''}`); };

await p.goto('http://127.0.0.1:5274/editor.html', { waitUntil: 'networkidle' });
await p.evaluate(() => localStorage.clear());
await p.reload({ waitUntil: 'networkidle' });
await p.waitForTimeout(600);
check(await p.evaluate(() => Boolean(document.getElementById('map'))), '编辑器加载');

const box = await p.locator('#map').boundingBox();
const at = (dx, dy) => ({ x: box.x + dx, y: box.y + dy });
const drag = async (a, c) => {
  await p.mouse.move(a.x, a.y);
  await p.mouse.down();
  await p.mouse.move((a.x + c.x) / 2, (a.y + c.y) / 2, { steps: 6 });
  await p.mouse.move(c.x, c.y, { steps: 6 });
  await p.mouse.up();
  await p.waitForTimeout(120);
};

// 掩体
await p.click('[data-tool="cover"]');
await drag(at(box.width * 0.5 - 40, box.height * 0.35), at(box.width * 0.5 + 40, box.height * 0.35 + 30));
// 高台
await p.click('[data-tool="platform"]');
await drag(at(box.width * 0.5 - 70, box.height * 0.62), at(box.width * 0.5 + 70, box.height * 0.62 + 60));
// 坡道（从台边往外拉）
await p.click('[data-tool="stairs"]');
await drag(at(box.width * 0.5, box.height * 0.78), at(box.width * 0.5, box.height * 0.64));
// 刷怪点
await p.click('[data-tool="spawn"]');
await p.mouse.click(...Object.values(at(box.width * 0.42, box.height * 0.3)));
await p.mouse.click(...Object.values(at(box.width * 0.58, box.height * 0.3)));

await p.waitForTimeout(700);
console.log('mem', JSON.stringify(await p.evaluate(() => {
  const st = window.__EDITOR__.state;
  const r = st.pack.rooms[st.room];
  return { layout: (r.layout ?? []).length, stairs: (r.stairs ?? []).length, spawns: (r.waves?.[0]?.spawns ?? []).length, tool: st.tool };
})));
const draft = await p.evaluate(() => JSON.parse(localStorage.getItem('echo.editor.draft') || '{}'));
const room = draft.rooms?.[0] ?? {};
check((room.layout ?? []).length === 2, '画出 2 个方块', `${(room.layout ?? []).length}`);
check((room.stairs ?? []).length === 1, '拉出 1 段坡道', `${(room.stairs ?? []).length}`);
check((room.waves?.[0]?.spawns ?? []).length === 2, '放上 2 个刷怪点', `${(room.waves?.[0]?.spawns ?? []).length}`);
const issues = await p.evaluate(() => document.getElementById('issues').textContent);
check(!/走不到门/.test(issues ?? ''), '门口可达（没有挡死）', (issues ?? '').slice(0, 60));

await p.screenshot({ path: '_verify/editor.png' });

// 试玩：地图送到游戏里
await p.click('#playBtn');
await p.waitForTimeout(400);
await p.goto('http://127.0.0.1:5274/?fresh=1&map=local', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__), null, { timeout: 20000 });
await p.click('#startBtn');
await p.waitForFunction(() => Boolean(window.__ECHO__.timing.music), null, { timeout: 30000 });
await p.waitForTimeout(1500);
const st = await p.evaluate(() => ({ pack: window.__ECHO__.pack, room: window.__ECHO__.room, wave: window.__ECHO__.wave }));
check(st.pack.id === 'mypack', '编辑器地图能直接在游戏里跑', JSON.stringify(st.pack));
check(st.pack.rooms === 1 && st.room === 0, '从第一间房开始', `room=${st.room}`);
check(st.wave.total >= 1, '读到了波次', JSON.stringify(st.wave));
check(errs.length === 0, '零报错', errs.join(' | '));
console.log(fail === 0 ? '\nPASS 地图编辑器' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
