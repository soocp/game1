import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 760 } });
p.on('pageerror', e => console.log('ERR', e.message));
await p.goto('http://127.0.0.1:4175/?fresh=1', { waitUntil: 'networkidle' });
await p.waitForFunction(() => Boolean(window.__ECHO__));
await p.click('#startBtn');
await p.waitForTimeout(3000);
const t = await p.evaluate(() => window.__ECHO__.timing);
let level = 0;
for (let i=0;i<5;i++){ level = Math.max(level, await p.evaluate(() => window.__ECHO__.musicLevel())); await p.waitForTimeout(200); }
console.log('生产构建：bpm=%s preRoll=%s 音乐起点=%s 电平=%s',
  t.bpm, t.preRoll.toFixed(2), t.music ? t.music.offsetSec.toFixed(2) : 'null', level.toFixed(3));
console.log(level > 0.01 ? 'PASS 生产包音乐可播放' : 'FAIL 生产包无音乐');
await b.close();
