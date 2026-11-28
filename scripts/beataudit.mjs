/**
 * beataudit —— 节拍对齐审计（改造清单 T1）
 *
 * 检查三件事：
 *   1. 第 0 拍 = musicStart + preRoll（全项目只有一个 0 拍）
 *   2. 音乐起点拍在小节线上（bar 对齐）
 *   3. 攻击的发射时刻距整拍 ≤ 25ms
 *
 * 注意：审计的是"排程真值"（AudioContext 时间轴），不是声卡 DAC 输出；
 * 设备真实延迟由 ?calib=1 校准，两者相互独立。
 */
import { chromium } from 'playwright-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.env.ECHO_URL || 'http://127.0.0.1:5274/?fresh=1';
const ROOMS = [1, 3, 4, 5, 7];
const LIMIT_MS = 25;

const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.__ECHO__), null, { timeout: 20000 });
await page.click('#startBtn');
await page.waitForTimeout(1200);

let fail = 0;
const rows = [];

for (const idx of ROOMS) {
  await page.evaluate((i) => window.__ECHO__.jump(i), idx);
  await page.waitForTimeout(700);

  const t = await page.evaluate(() => window.__ECHO__.timing);
  const barSec = (4 * 60) / t.bpm;
  const preRollErrMs = Math.abs((t.beatZero - t.audioStart) - t.preRoll) * 1000;
  const off = t.music?.offsetSec ?? 0;
  const rel = off - 0.04;
  const barErrMs = Math.abs(rel - Math.round(rel / barSec) * barSec) * 1000;

  await page.waitForTimeout(9200);
  const log = await page.evaluate(() => window.__ECHO__.laserLog);
  // 瞬时 RMS 会撞到安静段落，取 1.2s 内的最大值
  let level = 0;
  for (let i = 0; i < 6; i++) {
    const v = await page.evaluate(() => window.__ECHO__.musicLevel());
    level = Math.max(level, v);
    await page.waitForTimeout(200);
  }
  const devs = log.map((l) => Math.abs(l.devMs));
  const maxDev = devs.length ? Math.max(...devs) : 0;
  const avgDev = devs.length ? devs.reduce((a, b) => a + b, 0) / devs.length : 0;

  rows.push({ room: idx, preRollErrMs, barErrMs, beams: devs.length, maxDev, avgDev, bpm: t.bpm, grid: t.grid, level });
  if (preRollErrMs > 5 || barErrMs > 5 || maxDev > LIMIT_MS) fail++;
  if ((level ?? 0) < 0.005) fail++;
}

console.log('room | 预卷误差ms | 小节对齐ms | 光束 | 落点最大偏差ms | 平均ms | BPM | grid | 音乐电平');
for (const r of rows) {
  console.log(
    `${String(r.room).padStart(4)} | ${r.preRollErrMs.toFixed(2).padStart(10)} | ${r.barErrMs.toFixed(2).padStart(10)} | ` +
    `${String(r.beams).padStart(4)} | ${r.maxDev.toFixed(1).padStart(14)} | ${r.avgDev.toFixed(1).padStart(6)} | ${r.bpm} | ${r.grid} | ${(r.level ?? 0).toFixed(3)}`,
  );
}
console.log(fail === 0 ? '\nPASS 节拍审计：偏移 ≤5ms、攻击落点 ≤25ms' : `\nFAIL ${fail} 项超阈值`);
await browser.close();
process.exit(fail === 0 ? 0 : 1);
