/**
 * roomshot —— 进指定房间、定点、定朝向截图（检查布局与巨构）
 * 用法：node scripts/roomshot.mjs <roomIndex> <x> <z> <yawDeg> <pitchDeg> <name> [waitMs]
 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const [room, x, z, yawDeg, pitchDeg, name, waitMs] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
await page.goto('http://127.0.0.1:5274/', { waitUntil: 'networkidle' });
await page.waitForTimeout(500);
await page.click('#startBtn');
// 等开局真正开始（两首曲子解码完）再跳房，否则 jump 会被随后的 loadRoom(0) 覆盖
await page.waitForFunction(() => Boolean(window.__ECHO__.timing.music), null, { timeout: 30000 });
await page.waitForTimeout(300);
await page.evaluate((r) => window.__ECHO__.jump(r), Number(room));
await page.waitForTimeout(900);
await page.evaluate(([px, pz, yaw, pitch]) => {
  window.__ECHO__.teleport(Number(px), Number(pz));
  window.__ECHO__.look((Number(yaw) * Math.PI) / 180, (Number(pitch) * Math.PI) / 180);
}, [x, z, yawDeg, pitchDeg]);
await page.waitForTimeout(Number(waitMs ?? 1200));
await page.screenshot({ path: `_verify/${name}.png` });
const st = await page.evaluate(() => ({ beat: +window.__ECHO__.beat.toFixed(1), enemies: window.__ECHO__.enemies, calls: window.__ECHO__.diag().calls }));
console.log(name, JSON.stringify(st));
if (errs.length) console.log(errs.join('\n'));
await browser.close();
