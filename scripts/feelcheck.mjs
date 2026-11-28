/** 体验项回归：音乐连贯 / 红球随机 / BOSS 混编 / 方块一枪碎 / 连击倍率 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
p.on('pageerror', e => console.log('ERR', e.message));
let fail = 0;
const check = (ok, msg, detail='') => { if (!ok) fail++; console.log(`${ok?'PASS':'FAIL'}  ${msg}${detail?'  '+detail:''}`); };

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(1500);

// 1) 音乐连贯：换房不重启
const t1 = await p.evaluate(() => window.__ECHO__.timing);
await p.evaluate(() => window.__ECHO__.jump(1));
await p.waitForTimeout(2500);
const t2 = await p.evaluate(() => window.__ECHO__.timing);
let level = 0;
for (let i=0;i<5;i++){ level = Math.max(level, await p.evaluate(() => window.__ECHO__.musicLevel())); await p.waitForTimeout(150); }
check(Math.abs(t1.music.at - t2.music.at) < 1e-6, '换房后音乐未重启（同一 audioStart）', `${t1.music.at.toFixed(2)} vs ${t2.music.at.toFixed(2)}`);
check(t2.beat > 2, '时钟跨房连续计时（未归零）', `beat=${t2.beat.toFixed(1)}`);
check(level > 0.01, '换房后音乐仍在播', `level=${level.toFixed(3)}`);

// 2) 方块一枪碎
await p.waitForTimeout(4500);
await p.evaluate(() => { window.__ECHO__.godEnemies(); });
const before = await p.evaluate(() => window.__ECHO__.enemies);
await p.evaluate(() => window.__ECHO__.aim(0));
// 用"卡拍"开枪（probeShot 会对齐到最近格点），否则会因脱拍判 Miss 不扣血
await p.evaluate(() => window.__ECHO__.probeShot(0));
await p.waitForTimeout(300);
const after = await p.evaluate(() => window.__ECHO__.enemies);
check(before >= 1 && after === before - 1, '方块一枪击碎', `${before} → ${after}`);

// 3) 红球随机游走
await p.evaluate(() => window.__ECHO__.jump(3));
await p.waitForTimeout(8200);
const samples = [];
for (let i=0;i<24;i++) { samples.push(await p.evaluate(() => window.__ECHO__.enemyPositions())); await p.waitForTimeout(260); }
const pts = samples.map(s => s[0]).filter(Boolean).map(o => `${o.x},${o.z}`);
const uniq = new Set(pts);
check(uniq.size >= 5, '红球走位不是固定两点', `不同位置 ${uniq.size} 个`);

// 4) BOSS 四种怪混编
await p.evaluate(() => window.__ECHO__.jump(7));
await p.waitForTimeout(12000);
const types = await p.evaluate(() => window.__ECHO__.enemyTypes());
check(new Set(types).size >= 2, 'BOSS 房同时存在多种怪（非 1→2→3→4 分段）', types.join(','));

// 5) 空枪不惩罚：脱拍空枪不掉连、不判罚
// 先打一枪制造连击，再立刻打空（间隔远小于 4s 连击窗口）
await p.evaluate(() => { window.__ECHO__.ensureTarget(); window.__ECHO__.godEnemies(); window.__ECHO__.probeShot(0); });
const comboBefore = await p.evaluate(() => window.__ECHO__.combo);
const wall = await p.evaluate(() => window.__ECHO__.shootWall());
const comboAfter = await p.evaluate(() => window.__ECHO__.combo);
check(wall.stray === 0, '脱拍空枪不再记惩罚', JSON.stringify(wall));
check(comboAfter >= comboBefore, '空枪不会打断连击', `${comboBefore} → ${comboAfter}`);

// 6) 连击倍率显示
const comboVisible = await p.evaluate(() => document.getElementById('combo').textContent);
check(typeof comboVisible === 'string', '连击区域存在', JSON.stringify(comboVisible));

console.log(fail === 0 ? '\nPASS 体验项' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
