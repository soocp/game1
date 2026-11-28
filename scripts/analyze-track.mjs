/**
 * 分析给定音频的 BPM / 首拍偏移 / 小节头
 * 做法：WebAudio 解码 → 单声道 → 半波整流差分能量包络 → 自相关定周期 → 相位扫描定首拍
 * 输出直接用于 TrackDef 的 bpm / offsetSec
 */
import { chromium } from 'playwright-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.env.ECHO_URL || 'http://127.0.0.1:5274/';
const FILE = process.env.TRACK || '/audio/track.mp3';

const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(URL, { waitUntil: 'domcontentloaded' });

const result = await page.evaluate(async (file) => {
  const res = await fetch(file);
  const buf = await res.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, 48000);
  const audio = await ctx.decodeAudioData(buf);

  const sr = audio.sampleRate;
  const ch0 = audio.getChannelData(0);
  const ch1 = audio.numberOfChannels > 1 ? audio.getChannelData(1) : null;
  const n = ch0.length;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];

  // 半波整流差分能量（对鼓点极其敏感），hop 512
  const hop = 512;
  const frames = Math.floor(n / hop);
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    const base = f * hop;
    for (let i = 1; i < hop; i++) {
      const d = mono[base + i] - mono[base + i - 1];
      if (d > 0) e += d * d;
    }
    env[f] = Math.sqrt(e / hop);
  }

  // 去局部均值（抑制整体音量变化）
  const smooth = new Float32Array(frames);
  const W = 16;
  for (let f = 0; f < frames; f++) {
    let s = 0, c = 0;
    for (let k = -W; k <= W; k++) {
      const j = f + k;
      if (j >= 0 && j < frames) { s += env[j]; c++; }
    }
    smooth[f] = Math.max(0, env[f] - s / c);
  }

  const fps = sr / hop;
  const lagMin = Math.floor(fps * 60 / 190); // 190 BPM
  const lagMax = Math.ceil(fps * 60 / 60);   // 60 BPM
  const ac = new Float32Array(lagMax + 2);
  for (let lag = lagMin - 1; lag <= lagMax + 1; lag++) {
    let s = 0;
    for (let f = 0; f + lag < frames; f++) s += smooth[f] * smooth[f + lag];
    ac[lag] = s / Math.max(1, frames - lag);
  }
  // 找峰
  let bestLag = lagMin, best = -Infinity;
  for (let lag = lagMin; lag <= lagMax; lag++) if (ac[lag] > best) { best = ac[lag]; bestLag = lag; }

  // 抛物线细化
  const y0 = ac[bestLag - 1], y1 = ac[bestLag], y2 = ac[bestLag + 1];
  const delta = 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2 || 1e-9);
  const periodFrames = bestLag + delta;
  const bpmRaw = 60 * fps / periodFrames;

  // 倍频校验：若一半周期也强（说明抓到的是双拍），取更接近 90-140 的
  const candidates = [];
  for (const mult of [0.5, 1, 2]) {
    const lag = Math.round(periodFrames * mult);
    if (lag >= lagMin && lag <= lagMax) candidates.push({ bpm: 60 * fps / lag, score: ac[lag], lag });
  }
  candidates.sort((a, b) => b.score - a.score);
  const pick = candidates.find((c) => c.bpm >= 80 && c.bpm <= 160) || candidates[0];
  const bpm = pick.bpm;

  // 二维细扫：BPM ±2、相位 4ms 步进，最大化"落点处的包络峰值均值"
  const scoreGrid = (bpmTry, phaseFrames) => {
    const periodT = fps * 60 / bpmTry;
    let sum = 0, cnt = 0;
    for (let b = 0; ; b++) {
      const f = Math.round(phaseFrames + b * periodT);
      if (f >= frames - 3) break;
      let m = 0;
      for (let k = -2; k <= 2; k++) m = Math.max(m, smooth[f + k] ?? 0);
      sum += m;
      cnt++;
    }
    return cnt ? sum / cnt : 0;
  };

  let bestBpm = bpm, bestPhaseFrames = 0, bestScore = -Infinity;
  for (let bt = bpm - 2; bt <= bpm + 2; bt += 0.02) {
    const periodT = fps * 60 / bt;
    for (let ph = 0; ph < periodT; ph += fps * 0.004) {
      const sc = scoreGrid(bt, ph);
      if (sc > bestScore) { bestScore = sc; bestBpm = bt; bestPhaseFrames = ph; }
    }
  }
  const offsetSec = bestPhaseFrames / fps;
  const period = fps * 60 / bestBpm;

  // 每拍强度（判断小节头）
  const beatStrength = [];
  for (let b = 0; b < 128; b++) {
    const f = Math.round(bestPhaseFrames + b * period);
    if (f >= frames) break;
    let m = 0;
    for (let k = -2; k <= 2; k++) m = Math.max(m, smooth[f + k] ?? 0);
    beatStrength.push(+m.toFixed(3));
  }
  let bestBar = 0, bestBarScore = -Infinity;
  for (let p = 0; p < 4; p++) {
    let s = 0;
    for (let b = p; b < beatStrength.length; b += 4) s += beatStrength[b];
    if (s > bestBarScore) { bestBarScore = s; bestBar = p; }
  }

  // 段落能量（每 4 小节一段），用于给各房间挑起始位置
  const barSec = 4 * 60 / bestBpm;
  const sections = [];
  for (let t = 0; t + barSec <= audio.duration; t += barSec * 4) {
    const f0 = Math.floor((t + offsetSec) * fps);
    const f1 = Math.floor((t + barSec * 4 + offsetSec) * fps);
    let s = 0, c = 0;
    for (let f = Math.max(0, f0); f < Math.min(frames, f1); f++) { s += smooth[f]; c++; }
    sections.push({ atSec: +t.toFixed(1), energy: +(c ? s / c : 0).toFixed(3) });
  }

  return {
    durationSec: +(audio.duration).toFixed(2),
    sampleRate: sr,
    channels: audio.numberOfChannels,
    bpmRaw: +bpmRaw.toFixed(2),
    bpm: +bestBpm.toFixed(2),
    offsetSec: +offsetSec.toFixed(4),
    score: +bestScore.toFixed(3),
    downbeatIndex: bestBar,
    barSec: +barSec.toFixed(3),
    bars: +(audio.duration / barSec).toFixed(1),
    sections,
    beatStrength: beatStrength.slice(0, 16),
    envFrames: frames,
    fps: +fps.toFixed(2),
  };
}, FILE);

console.log(JSON.stringify(result, null, 1));
await browser.close();
