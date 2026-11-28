/**
 * leveltest —— 新关卡 / 教程 / 章节衔接的行为回归
 * 覆盖：换章换曲、波次推进条件、紫球同屏上限、掩体挡光、教程开关、新关卡无台词
 */
import { chromium } from 'playwright-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
await page.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await page.waitForTimeout(400);
await page.click('#startBtn');
// 两首曲子都要解码完才会开局：必须等到时钟真的起来，别用固定等待
await page.waitForFunction(() => Boolean(window.__ECHO__.timing.music), null, { timeout: 30000 });
await page.waitForTimeout(400);

let pass = 0;
let fail = 0;
const check = (ok, name, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};

const E = () => page.evaluate.bind(page);

// ---------- 房间表结构 ----------
const rooms = await page.evaluate(() => ({
  ids: window.__ECHO__.roomIds,
  count: window.__ECHO__.roomCount,
}));
check(rooms.count === 14, '房间总数 14', String(rooms.count));
check(rooms.ids.includes('gate') && rooms.ids.includes('n4'), '包含气闸与四个新房间', rooms.ids.join(','));

// ---------- 教程段：沿用原曲 ----------
{
  const st = await page.evaluate(() => ({ track: window.__ECHO__.track, bpm: window.__ECHO__.timing.bpm }));
  check(Math.abs(st.track.bpm - 120) < 0.01, '教程段沿用原曲（120 BPM）', st.track.name);
  check(Math.abs(st.bpm - 120) < 0.01, '教程段节拍时钟 120', String(st.bpm));
}

// ---------- 试玩段：教程开启 ----------
{
  const t = await page.evaluate(() => window.__ECHO__.tutorial);
  check(t.enabled && t.index === 0, '大厅：教程第 1 步开启', JSON.stringify(t));
  const card = await page.evaluate(() => !document.getElementById('tutorialCard').classList.contains('hidden'));
  check(card, '教程卡片可见');
}

// ---------- 第二章：换曲 + 换 BPM + 关旁白 ----------
await page.evaluate(() => window.__ECHO__.jump(9));
await page.waitForTimeout(1800);
{
  const st = await page.evaluate(() => ({
    ch: window.__ECHO__.chapter,
    track: window.__ECHO__.track,
    timing: window.__ECHO__.timing,
    tut: window.__ECHO__.tutorial,
    sub: window.__ECHO__.subtitle,
  }));
  check(st.ch === 1, '进第一关：chapter=1', String(st.ch));
  check(Math.abs(st.track.bpm - 130.83) < 0.01, '换到第一关曲子（130.83 BPM）', st.track.name);
  check(Math.abs(st.timing.bpm - 130.83) < 0.01, '节拍时钟跟着换成 130.83', String(st.timing.bpm));
  check(!st.tut.enabled, '第一关关掉教程卡', JSON.stringify(st.tut));
  check(st.sub === '', '第一关不播旁白（字幕为空）', `"${st.sub}"`);
}

// ---------- 波次：必须清完上一波才会出下一波 ----------
{
  await page.evaluate(() => window.__ECHO__.nextWave());
  await page.waitForTimeout(300);
  const w1 = await page.evaluate(() => window.__ECHO__.wave);
  check(w1.index === 0 && w1.alive > 0, '第 1 波自动刷出', JSON.stringify(w1));

  const w1b = await page.evaluate(() => window.__ECHO__.nextWave());
  check(w1b.index === 0, '没清场时不刷下一波（波次闸门）', JSON.stringify(w1b));

  const w2 = await page.evaluate(() => {
    window.__ECHO__.killAll();
    return window.__ECHO__.nextWave();
  });
  await page.waitForTimeout(200);
  check(w2.index >= 1, '清场后推进到第 2 波', JSON.stringify(w2));
  const purple = await page.evaluate(() => window.__ECHO__.enemyTypes().filter((x) => x === 'E4').length);
  check(purple <= 2, '紫球同屏 ≤2（第一房）', String(purple));
}

// ---------- 掩体 ----------
{
  const d = await page.evaluate(() => window.__ECHO__.freeDistance(0, 2.2, 12, 0, 2.2, -12));
  check(d < 20, '中央掩体挡住直线弹道', `${d.toFixed(1)}m`);
  const blocks = await page.evaluate(() => window.__ECHO__.cover.length);
  check(blocks >= 4, '掩体进入小地图数据', `${blocks} 块`);
}

// ---------- 终局房：逐波推进，紫球始终 ≤2 ----------
{
  await page.evaluate(() => window.__ECHO__.jump(12));
  await page.waitForTimeout(800);
  let maxPurple = 0;
  let waves = 0;
  let last = null;
  for (let i = 0; i < 8; i++) {
    const st = await page.evaluate(() => {
      window.__ECHO__.killAll();
      const w = window.__ECHO__.nextWave();
      return { w, types: window.__ECHO__.enemyTypes() };
    });
    if (st.w.index < 0) continue;
    waves = st.w.index + 1;
    last = st.w;
    maxPurple = Math.max(maxPurple, st.types.filter((x) => x === 'E4').length);
    if (st.w.index >= st.w.total - 1) break;
  }
  check(waves === last?.total, '终局房 5 波全部可推进', `${waves}/${last?.total}`);
  check(maxPurple <= 2, '每一波紫球都 ≤2', `峰值 ${maxPurple}`);
  const fin = await page.evaluate(() => window.__ECHO__.wave);
  check(fin.spawned === fin.totalSpawns, '波次人数与总刷怪数对齐', `${fin.spawned}/${fin.totalSpawns}`);
}

// ---------- 回到试玩段：曲子换回、教程恢复 ----------
{
  await page.evaluate(() => window.__ECHO__.jump(1));
  await page.waitForTimeout(1500);
  const st = await page.evaluate(() => ({
    ch: window.__ECHO__.chapter,
    bpm: window.__ECHO__.timing.bpm,
    tut: window.__ECHO__.tutorial,
  }));
  check(st.ch === 0 && Math.abs(st.bpm - 120) < 0.01, '回教程段：BPM 换回 120', String(st.bpm));
  check(st.tut.enabled, '回试玩段：教程恢复');
}

// ---------- 换关后还能开枪（时钟归零不得卡住射速） ----------
{
  await page.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.ensureTarget(); });
  await page.waitForTimeout(600);
  for (let i = 0; i < 3; i++) { await page.evaluate(() => window.__ECHO__.fire(1)); await page.waitForTimeout(650); }
  const s0 = await page.evaluate(() => window.__ECHO__.stats.shots);
  check(s0 >= 3, '教程段能连续开枪', `${s0} 发`);

  await page.evaluate(() => window.__ECHO__.jump(8));
  await page.waitForTimeout(1200);
  const s1 = await page.evaluate(() => {
    const a = window.__ECHO__.stats.shots;
    window.__ECHO__.fire(1);
    return { a, b: window.__ECHO__.stats.shots, beat: window.__ECHO__.beat };
  });
  check(s1.b > s1.a, '换曲（时钟归零）后第一枪打得出去', `shots ${s1.a}→${s1.b}, beat ${s1.beat.toFixed(1)}`);
}

// ---------- 波次房的怪会攻击 ----------
{
  await page.evaluate(() => { window.__ECHO__.jump(9); window.__ECHO__.grantInvuln(90); });
  await page.waitForFunction(() => window.__ECHO__.enemies > 0, null, { timeout: 25000 }).catch(() => {});
  const b0 = await page.evaluate(() => window.__ECHO__.beams);
  await page.waitForTimeout(8000);
  const b1 = await page.evaluate(() => window.__ECHO__.beams);
  check(b1 > b0, '第一关的怪会放激光', `beams ${b0}→${b1}`);
}

// ---------- 暂停菜单：能点、能进设置、能校准 ----------
{
  await page.evaluate(() => window.__ECHO__.jump(1));
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);
  check((await page.evaluate(() => window.__ECHO__.state)) === 'paused', 'ESC 能暂停');

  const box = await page.evaluate(() => {
    const r = document.getElementById('pauseSettingsBtn').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.click(box.x, box.y);
  await page.waitForTimeout(400);
  const st = await page.evaluate(() => ({
    state: window.__ECHO__.state,
    settings: !document.getElementById('settingsScreen').classList.contains('hidden'),
  }));
  check(st.settings && st.state === 'paused', '暂停里点「设置」能打开（不会顺手继续游戏）', JSON.stringify(st));

  await page.click('#calibBtn');
  await page.waitForTimeout(500);
  check(await page.evaluate(() => window.__ECHO__.calibOpen), '校准界面能从设置打开');
  await page.click('#calibSkipBtn');
  await page.waitForTimeout(700);
  check(!(await page.evaluate(() => window.__ECHO__.calibOpen)), '校准能正常关闭');

  // 关掉设置、回到游戏
  await page.evaluate(() => document.getElementById('settingsBackBtn')?.click());
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
}

// ---------- 坡道可走 + 二段跳 ----------
{
  await page.evaluate(() => { window.__ECHO__.jump(9); window.__ECHO__.grantInvuln(180); });
  await page.waitForTimeout(700);
  // n1 两侧高台 1.6m，坡道在 x=±15、z=5.5 向 -z 抬升
  await page.evaluate(() => { window.__ECHO__.teleport(-15, 7.6); window.__ECHO__.look(0, 0); });
  await page.waitForTimeout(400);
  await page.keyboard.down('KeyW');
  let peak = 0;
  for (let i = 0; i < 26; i++) {
    await page.waitForTimeout(120);
    peak = Math.max(peak, await page.evaluate(() => window.__ECHO__.player.y));
    if (peak > 1.5) break;
  }
  await page.keyboard.up('KeyW');
  check(peak > 1.5, '沿坡道走上 1.6m 高台（不用跳）', `峰值 y=${peak.toFixed(2)}`);

  // 走到 2.4m 掩体前面：不应该被"抬升"爬上去（放宽抬升量后必须守住这条）
  await page.evaluate(() => { window.__ECHO__.teleport(0, 6); window.__ECHO__.look(0, 0); });
  await page.waitForTimeout(400);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1200);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(300);
  const atCover = await page.evaluate(() => window.__ECHO__.player);
  check(atCover.y < 0.6, '撞掩体不会被抬上去', `y=${atCover.y.toFixed(2)} z=${atCover.z.toFixed(2)}`);

  await page.evaluate(() => window.__ECHO__.teleport(0, 8));
  await page.waitForTimeout(600);
  const seq = await page.evaluate(async () => {
    const tap = () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
      setTimeout(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true })), 40);
    };
    const out = [];
    for (let i = 0; i < 3; i++) {
      tap();
      await new Promise((r) => setTimeout(r, 220));
      out.push(window.__ECHO__.player.jumpsUsed);
    }
    return { seq: out, y: window.__ECHO__.player.y };
  });
  check(seq.seq[0] === 1 && seq.seq[1] === 2 && seq.seq[2] === 2,
    '二段跳：两次有效、第三次无效', JSON.stringify(seq.seq));
  await page.waitForTimeout(900);
}

// ---------- 稳定性 ----------
await page.waitForTimeout(2500);
{
  const st = await page.evaluate(() => ({ fatal: document.getElementById('fatalBar')?.textContent ?? '', p: window.__ECHO__.player }));
  check(!st.fatal, '没有运行错误条', st.fatal);
  check(Number.isFinite(st.p.x) && Number.isFinite(st.p.z), '坐标没有 NaN', JSON.stringify(st.p));
}

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (errs.length) console.log(errs.join('\n'));
await browser.close();
process.exit(fail === 0 && errs.length === 0 ? 0 : 1);
