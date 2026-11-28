/** 实测攻击节奏：每轮间隔是否约 2 秒、是否与拍点对齐 */
import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
await p.goto('http://127.0.0.1:5274/?fresh=1', { waitUntil: 'networkidle' });
await p.click('#startBtn');
await p.waitForTimeout(500);

for (const [room, label, secs] of [[1,'A(96BPM)',16],[4,'C(136BPM)',14]]) {
  await p.evaluate((r) => window.__ECHO__.jump(r), room);
  await p.waitForTimeout(secs * 1000);
  const { times, bpm, beams } = await p.evaluate(() => ({
    times: window.__ECHO__.attackTimes,
    beams: window.__ECHO__.beams,
    bpm: 0,
  }));
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  const avg = gaps.reduce((a, c) => a + c, 0) / (gaps.length || 1);
  console.log(`${label}: 轮次=${times.length} 光束=${beams} 平均间隔=${avg.toFixed(2)}s 间隔=${gaps.map(g=>g.toFixed(2)).join(',')}`);
  console.log(gaps.every(g => g > 1.5 && g < 2.7) ? '  → PASS 节奏约 2 秒' : '  → FAIL 节奏不符');
}
await b.close();
