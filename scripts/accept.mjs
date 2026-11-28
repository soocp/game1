/**
 * 验收脚本 v2：真实浏览器跑完整链路 + 关键机制回归
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.resolve('_verify');
fs.mkdirSync(OUT, { recursive: true });
const errors = [];
const results = [];

const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });

const log = (...a) => console.log(...a);
const ok = (name, cond, detail = '') => {
  results.push({ name, cond, detail });
  log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};
const shot = (n) => page.screenshot({ path: path.join(OUT, n) });
const api = (fn, ...args) => page.evaluate(({ fn, args }) => window.__ECHO__[fn](...args), { fn, args });

await page.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.__ECHO__), null, { timeout: 15000 });
await page.waitForTimeout(700);
await shot('v01-title.png');

await page.click('#startBtn');
await page.waitForTimeout(900);
ok('进入游戏后状态为 playing', (await page.evaluate(() => window.__ECHO__.state)) === 'playing');
await shot('v02-hub.png');

// D1：真实按键移动
const p0 = await page.evaluate(() => window.__ECHO__.player);
await page.keyboard.down('KeyW');
await page.waitForTimeout(700);
await page.keyboard.up('KeyW');
const p1 = await page.evaluate(() => window.__ECHO__.player);
ok('WASD 前进产生位移', p1.z - p0.z < -1.5, `dz=${(p1.z - p0.z).toFixed(2)}`);
ok('玩家站在地面（y=0）', Math.abs(p1.y) < 0.05, `y=${p1.y.toFixed(2)}`);

// 跳跃
await page.keyboard.down('Space');
await page.waitForTimeout(120);
await page.keyboard.up('Space');
await page.waitForTimeout(120);
const airborne = await page.evaluate(() => window.__ECHO__.player);
ok('空格起跳离地', airborne.y > 0.2, `y=${airborne.y.toFixed(2)}`);
await page.waitForTimeout(1200);

// 暂停（ESC 解除指针锁定）
await page.keyboard.press('Escape');
await page.waitForTimeout(500);
const paused = await page.evaluate(() => !document.getElementById('pauseScreen').classList.contains('hidden'));
ok('ESC 暂停界面', paused);
if (paused) {
  await page.evaluate(() => document.getElementById('resumeBtn').click());
  await page.waitForTimeout(600);
}

// 房间 A：谱面刷怪 & 判定
await api('jump', 1);
await page.waitForTimeout(10500);
const spawnLog = await page.evaluate(() => window.__ECHO__.spawnLog);
ok('按谱面 beat 刷怪（首个刷怪点=谱面第 8 拍）',
  spawnLog.length > 0 && Math.abs(spawnLog[0].chartBeat - 8) < 0.15, JSON.stringify(spawnLog));
await shot('v03-roomA-enemy.png');

await page.evaluate(() => { window.__ECHO__.ensureTarget(); window.__ECHO__.godEnemies(); });
const st1 = await page.evaluate(() => window.__ECHO__.probeShot(0));
ok('射线命中并给出判定', Boolean(st1) && st1.fired && st1.tier === 'Perfect', JSON.stringify(st1));

// 清单 T4：按拍开枪必须得 Perfect
await page.waitForTimeout(320);
await page.evaluate(() => { window.__ECHO__.ensureTarget(); window.__ECHO__.godEnemies(); });
const onBeat = await page.evaluate(() => window.__ECHO__.probeShot(0));
ok('按拍开枪判 Perfect', Boolean(onBeat) && onBeat.tier === 'Perfect', JSON.stringify(onBeat));
await page.waitForTimeout(320);
await page.evaluate(() => { window.__ECHO__.ensureTarget(); window.__ECHO__.godEnemies(); });
const offBeat = await page.evaluate(() => window.__ECHO__.probeShot(124));
ok('脱拍开枪不判 Perfect', Boolean(offBeat) && offBeat.tier !== 'Perfect', JSON.stringify(offBeat));
await shot('v04-hit-judge.png');

// 清场 → 开门
await api('spawnAll');
await page.waitForTimeout(700);
await api('killAll');
await page.waitForTimeout(1700);
const cleared = await page.evaluate(() => window.__ECHO__.cleared);
ok('击杀全部后清场', cleared);
await shot('v05-cleared-door.png');

// 走向门洞 → 下一房
await api('teleport', 0, -12.5);
await page.waitForTimeout(900);
const roomIdx = await page.evaluate(() => window.__ECHO__.room);
ok('穿过门洞推进到下一房', roomIdx === 2, `roomIndex=${roomIdx}`);
await shot('v06-corridor.png');

// 死亡 → 重生
await api('hurt', 400);
await page.waitForTimeout(200);
const dead = await page.evaluate(() => window.__ECHO__.player);
ok('伤害致死', dead.alive === false, `hp=${dead.hp}`);
await page.waitForTimeout(4200);
const revived = await page.evaluate(() => window.__ECHO__.player);
ok('死亡后自动重生且满血', revived.alive === true && revived.hp === 100, `hp=${revived.hp}`);

// 各房间外观 + 敌人刷出
for (const [idx, tag] of [[3, 'E2-red'], [4, 'E3-blue'], [5, 'E4-chain'], [7, 'boss']]) {
  await api('jump', idx);
  // 轮询等待刷怪：按拍排程，进房时刻不同会导致首波时间浮动
  let n = 0;
  for (let t = 0; t < 60; t++) {
    await page.waitForTimeout(300);
    n = await page.evaluate(() => window.__ECHO__.enemies);
    if (n > 0) break;
  }
  ok(`房间 ${idx} 刷出敌人`, n > 0, `n=${n}`);
  await page.waitForTimeout(300);
  await shot(`v07-${tag}.png`);
}

// 补给
await api('jump', 6);
await page.waitForTimeout(900);
await api('hurt', 60);
await page.waitForTimeout(200);
const hurtState = await page.evaluate(() => window.__ECHO__.player);
await api('teleport', -3.2, -1.5);
await page.waitForTimeout(600);
const healed = await page.evaluate(() => window.__ECHO__.player);
ok('补给房回血', healed.hp > hurtState.hp, `${hurtState.hp.toFixed(0)}→${healed.hp.toFixed(0)}`);
await shot('v08-supply.png');

// 终端 → 结局
await api('jump', 13);
await page.waitForTimeout(800);
await api('teleport', 0, -7.2);
await page.waitForTimeout(600);
await shot('v09-terminal.png');
await page.keyboard.down('KeyE');
await page.waitForTimeout(320);
await page.keyboard.up('KeyE');
await page.waitForTimeout(9000);
const termShown = await page.evaluate(() => !document.getElementById('terminalScreen').classList.contains('hidden'));
ok('走近终端出现名字输入', termShown);
await shot('v10-terminal-input.png');
if (termShown) {
  await page.fill('#nameInput', 'WUBAGE');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1100);
  const endShown = await page.evaluate(() => !document.getElementById('endScreen').classList.contains('hidden'));
  ok('输入名字进入「破墙」结局', endShown);
  await shot('v11-ending.png');
}

log('--- errors ---');
log(errors.length ? [...new Set(errors)].join('\n') : 'none');
const failed = results.filter((r) => !r.cond).length;
log(`\nSUMMARY: ${results.length - failed} passed / ${results.length} checks`);
fs.writeFileSync(path.join(OUT, 'accept.json'), JSON.stringify({ results, errors: [...new Set(errors)] }, null, 2));
await browser.close();
