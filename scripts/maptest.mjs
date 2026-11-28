/** maptest —— 自定义关卡包：校验 + 载入 + 试玩 端到端 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
const errs = []; p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
let fail = 0;
const check = (ok, name, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${d ? '  ' + d : ''}`); };

await p.goto('http://127.0.0.1:5274/?fresh=1&map=demo', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__), null, { timeout: 20000 });
await p.click('#startBtn');
await p.waitForFunction(() => Boolean(window.__ECHO__.timing.music), null, { timeout: 30000 });
await p.waitForTimeout(2500);
const st = await p.evaluate(() => ({ pack: window.__ECHO__.pack, room: window.__ECHO__.room, track: window.__ECHO__.track.name, tut: window.__ECHO__.tutorial, wave: window.__ECHO__.wave }));
check(st.pack.id === 'demo', '按 ?map=demo 载入自定义关卡', JSON.stringify(st.pack));
check(st.pack.rooms === 2 && st.room === 0, '从第一间房开始', `room=${st.room}`);
check(!st.tut.enabled, '自定义关卡不开教程');
check(st.wave.total === 3, '读到 3 波', JSON.stringify(st.wave));

// 校验器：坏数据必须被拦住
const bad = await p.evaluate(async () => {
  const mod = await import('/src/level/LevelPack.ts');
  const cases = {
    noDoor: { id: 'x', name: 'x', rooms: [{ id: 'r', title: 't', kind: 'arena', size: [30, 10, 30], accent: 0xffffff, chapter: 1,
      layout: [{ x: 0, z: 0, w: 30, d: 1.3, h: 4, kind: 'wall' }], waves: [{ spawns: [{ enemy: 'E1', anchor: [0, 0] }] }] }] },
    purple3: { id: 'y', name: 'y', rooms: [{ id: 'r', title: 't', kind: 'arena', size: [30, 10, 30], waves: [{ spawns: [
      { enemy: 'E4', anchor: [0, 0] }, { enemy: 'E4', anchor: [0.2, 0] }, { enemy: 'E4', anchor: [-0.2, 0] }] }] }] },
    badStep: { id: 'z', name: 'z', rooms: [{ id: 'r', title: 't', kind: 'arena', size: [30, 10, 30],
      stairs: [{ x: 0, z: 4, w: 4, dir: 'z-', len: 2, from: 0, to: 2.4 }], waves: [{ spawns: [{ enemy: 'E1', anchor: [0, 0] }] }] }] },
  };
  const out = {};
  for (const [k, v] of Object.entries(cases)) {
    const r = mod.validatePack(v);
    out[k] = { ok: Boolean(r.pack), msgs: r.issues.filter(i => i.level === 'error').map(i => i.message) };
  }
  return out;
});
check(!bad.noDoor.ok, '墙把人挡死 → 校验不通过', bad.noDoor.msgs.join(' / '));
check(!bad.purple3.ok, '一波三只紫球 → 校验不通过', bad.purple3.msgs.join(' / '));
check(!bad.badStep.ok, '坡道太陡 → 校验不通过', bad.badStep.msgs.join(' / '));

// 内置战役没被破坏
await p.evaluate(() => window.__ECHO__.loadPack({ id: 'builtin-check', name: 'b', rooms: [] }));
const back = await p.evaluate(() => window.__ECHO__.roomIds.length);
check(back >= 2, '内置房间表仍在', `${back} 间`);
check(errs.length === 0, '零报错', errs.join(' | '));
console.log(fail === 0 ? '\nPASS 自定义关卡' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
