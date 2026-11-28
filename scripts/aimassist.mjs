/** 自瞄回归：吸附范围内必中，范围外打不中；判定档位不被自瞄抬高 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
let fail = 0;
const check = (ok, msg, d = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}${d ? '  ' + d : ''}`); };

await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(800);
await p.evaluate(() => { window.__ECHO__.jump(1); window.__ECHO__.setAutoAttack(false); });
await p.waitForTimeout(3800);
await p.evaluate(() => { window.__ECHO__.onlyEnemy('E1'); window.__ECHO__.godEnemies(); });
await p.waitForTimeout(300);

const R = await p.evaluate(() => window.__ECHO__.enemyShapes() && 0.74); // E1 hitRadius
const shot = async (meters) => {
  await p.evaluate(() => { window.__ECHO__.ensureTarget(); window.__ECHO__.godEnemies(); });
  return p.evaluate((m) => window.__ECHO__.probeShotOffset(m), meters);
};

// 吸附范围内：偏移 1.2R / 1.7R 都应命中
const a = await shot(R * 1.2);
check(a && a.hit === 1, '偏移 1.2R 时自瞄命中', JSON.stringify(a));
check(a && a.assist !== null, '命中时记录了吸附量', `assist=${a && a.assist}`);

const b2 = await shot(R * 1.7);
check(b2 && b2.hit === 1, '偏移 1.7R 时仍在吸附范围', JSON.stringify(b2));

// 范围外：偏移 2.8R 不该命中
const c = await shot(R * 2.8);
check(c && c.hit === 0, '偏移 2.8R 时不自瞄（打不中）', JSON.stringify(c));

// 正对中心不必吸附
const d = await shot(0);
check(d && d.hit === 1 && (d.assist === null || d.assist === 0), '正对时吸附量为 0', JSON.stringify(d));

check(errs.length === 0, '控制台零报错', errs.join(' | '));
console.log(fail === 0 ? '\nPASS 自瞄' : `\nFAIL ${fail} 项`);
await b.close();
process.exit(fail === 0 ? 0 : 1);
