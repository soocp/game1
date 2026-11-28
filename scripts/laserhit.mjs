/** 验证：站着不动会被激光打中（护甲/血量下降）；横向移动可以躲开 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
const ok = (n, c, d='') => console.log(`${c?'PASS':'FAIL'}  ${n}${d?'  '+d:''}`);
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.click('#startBtn');
await p.waitForTimeout(400);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(6000); // 等第一只怪刷出

const before = await p.evaluate(() => window.__ECHO__.player);
await p.evaluate(() => window.__ECHO__.forceAttack());
await p.waitForTimeout(1400);
const after = await p.evaluate(() => window.__ECHO__.player);
const tookDamage = after.hp < before.hp || after.armor < before.armor;
ok('站着不动会被激光命中', tookDamage, `HP ${before.hp}→${after.hp} / ARM ${before.armor}→${after.armor}`);

// 二连：预警发出后立刻横移，应该躲开
await p.evaluate(() => window.__ECHO__.jump(1));
await p.waitForTimeout(6200);
const b2 = await p.evaluate(() => window.__ECHO__.player);
await p.evaluate(() => window.__ECHO__.forceAttack());
const posBefore = await p.evaluate(() => window.__ECHO__.player);
await p.evaluate((z) => window.__ECHO__.teleport(6, z), posBefore.z); // 0.6 秒内横移 6m 到别的线位
await p.waitForTimeout(1500);
const a2 = await p.evaluate(() => window.__ECHO__.player);
ok('预警期间横移可以躲开', a2.hp >= b2.hp && a2.armor >= b2.armor, `HP ${b2.hp}→${a2.hp} / ARM ${b2.armor}→${a2.armor}`);
await b.close();
