/** UI 回归：设置持久化 / 小地图 / 冲刺冷却条 / 旁白净化 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 760 } });
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
let fail = 0;
const check = (ok, msg, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${d ? '  ' + d : ''}`); };

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.waitForTimeout(500);

// ---------- 主菜单 ----------
check(await p.isVisible('#startBtn'), '主菜单有「继续」');
check(await p.isVisible('#newGameBtn'), '主菜单有「新游戏」');
check(await p.isVisible('#settingsBtn'), '主菜单有「设置」');

// ---------- 设置面板 ----------
await p.click('#settingsBtn');
await p.waitForTimeout(200);
check(await p.isVisible('#settingsScreen'), '设置面板可打开');
// 背景必须不透明（不能透出主菜单）
const bg = await p.evaluate(() => getComputedStyle(document.getElementById('settingsScreen')).backgroundColor);
check(bg !== 'rgba(0, 0, 0, 0)', '设置面板不透明', bg);

await p.evaluate(() => {
  const el = document.getElementById('setMusic');
  el.value = '35';
  el.dispatchEvent(new Event('input', { bubbles: true }));
  const sens = document.getElementById('setSens');
  sens.value = '160';
  sens.dispatchEvent(new Event('input', { bubbles: true }));
});
await p.waitForTimeout(150);
const stored = await p.evaluate(() => JSON.parse(localStorage.getItem('echo.settings.v1') || '{}'));
check(Math.abs(stored.music - 0.35) < 0.01, '音量写入本地存储', `music=${stored.music}`);
check(Math.abs(stored.sensitivity - 1.6) < 0.01, '灵敏度写入本地存储', `sens=${stored.sensitivity}`);

// 刷新后保持
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#settingsBtn');
await p.waitForTimeout(150);
const after = await p.evaluate(() => document.getElementById('setMusic').value);
check(after === '35', '刷新后设置仍保留', `music=${after}`);

// 恢复默认
await p.click('#resetSettingsBtn');
await p.waitForTimeout(120);
const def = await p.evaluate(() => document.getElementById('setMusic').value);
check(def === '80', '恢复默认可生效', `music=${def}`);
await p.click('#settingsBackBtn');
await p.waitForTimeout(150);

// ---------- 进游戏：小地图 / 冲刺条 ----------
await p.click('#startBtn');
await p.waitForTimeout(800);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(7000);

const mapPix = await p.evaluate(() => window.__ECHO__.minimapPixels);
check(mapPix > 400, '小地图有内容（房间/敌人/玩家）', `${mapPix} px`);

const cd0 = await p.evaluate(() => window.__ECHO__.dashCd);
check(cd0 <= 0.05, '初始冲刺可用', `${cd0.toFixed(2)}`);
await p.evaluate(() => { window.__ECHO__.player; });
// 触发一次真实冲刺：按住 W + Shift 一帧
await p.keyboard.down('KeyW');
await p.waitForTimeout(120);
await p.keyboard.down('ShiftLeft');
await p.waitForTimeout(350); // 给低帧率无头环境留出至少一帧 update
await p.keyboard.up('ShiftLeft');
await p.keyboard.up('KeyW');
const cd1 = await p.evaluate(() => window.__ECHO__.dashCd);
check(cd1 > 0.05, '冲刺后进入冷却', `${cd1.toFixed(2)}`);
const bar = await p.evaluate(() => ({
  inline: document.getElementById('dashBarFill').style.transform,
  cd: window.__ECHO__.dashCd,
}));
const m = /scaleX\(([\d.]+)\)/.exec(bar.inline || '');
const shown = m ? Number(m[1]) : -1;
check(Math.abs(shown - (1 - bar.cd)) < 0.08, '冷却条与冲刺冷却同步', `bar=${shown} cd=${bar.cd.toFixed(2)}`);

await p.waitForTimeout(1200);
const cd2 = await p.evaluate(() => window.__ECHO__.dashCd);
check(cd2 <= 0.05, '冷却会走完', `${cd2.toFixed(2)}`);

// ---------- 旁白净化 ----------
const bad = await p.evaluate(() => {
  const t = window.__ECHO__.subtitle || '';
  return { text: t, dropped: window.__ECHO__.droppedLines };
});
check(bad.dropped === 0, '内置台词没有一句被过滤器拦下', `dropped=${bad.dropped}`);

check(errs.length === 0, '控制台零报错', errs.join(' | '));
console.log(fail === 0 ? '\nPASS UI' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
