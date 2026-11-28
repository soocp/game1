/** 紫色怪：不放激光、天基光线卡点落地、站圈里吃高伤；护盾 5 秒回复 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
p.on('pageerror', e => console.log('ERR', e.message));
let fail = 0;
const check = (ok, msg, d='') => { if (!ok) fail++; console.log(`${ok?'PASS':'FAIL'}  ${msg}${d?'  '+d:''}`); };

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(700);

// D 房（只有 E4 紫怪）
await p.evaluate(() => { window.__ECHO__.jump(5); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(9000);
const types = await p.evaluate(() => window.__ECHO__.enemyTypes());
const beforeBeams = await p.evaluate(() => window.__ECHO__.beams);
const hpBefore = await p.evaluate(() => window.__ECHO__.player);
await p.evaluate(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(1500);
const after = await p.evaluate(() => ({
  beams: window.__ECHO__.beams,
  strikes: window.__ECHO__.strikes,
  hp: window.__ECHO__.player,
}));
check(types.every((t) => t === 'E4'), 'D 房只有紫色怪', types.join(','));
check(after.beams === beforeBeams, '紫色怪不放激光', `beams ${beforeBeams}→${after.beams}`);
check(after.strikes >= 1, '紫色怪释放天基光线', `strikes=${after.strikes}`);
const lost = (hpBefore.hp + hpBefore.armor) - (after.hp.hp + after.hp.armor);
check(lost >= 30, '站在预判圈里吃高伤害', `损失 ${lost.toFixed(1)}（≈${lost.toFixed(0)}）`);
check(lost > 25, '天基伤害高于普通激光(25)', `${lost.toFixed(0)}`);

// 护盾回复：等 5 秒后护甲开始涨
const a1 = await p.evaluate(() => window.__ECHO__.player.armor);
await p.waitForTimeout(6500);
const a2 = await p.evaluate(() => window.__ECHO__.player.armor);
check(a2 > a1, '护盾 5 秒未受伤自动回复', `${a1.toFixed(1)} → ${a2.toFixed(1)}`);

console.log(fail === 0 ? '\nPASS 紫色/护盾' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
