/**
 * analyze2 —— 分析任意曲目的 BPM / 首拍 / 段落能量
 * 用法：node scripts/analyze2.mjs /audio/track2.mp3
 * 与 analyze-track.mjs 同一套算法，但失败时会打印真实原因。
 */
import { chromium } from 'playwright-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.ECHO_URL || 'http://127.0.0.1:5274/';
const FILE = process.argv[2] || '/audio/track2.mp3';

const browser = await chromium.launch({
  executablePath: EDGE,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
const resp = await page.goto('about:blank');
console.log('page', page.url(), resp && resp.status());

import { readFileSync } from 'node:fs';
const raw = readFileSync(process.argv[3] || 'public/audio/track2.mp3');
const b64 = raw.toString('base64');
console.log('bytes', raw.length);

const result = await page.evaluate(async (b64in) => {
  const fail = (m) => ({ error: m });
  let buf;
  try {
    const bin = atob(b64in);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    buf = u8.buffer;
  } catch (e) {
    return fail('b64: ' + String(e));
  }

  let audio;
  try {
    const ctx = new OfflineAudioContext(1, 1, 48000);
    audio = await ctx.decodeAudioData(buf.slice(0));
  } catch (e) {
    return fail('decode: ' + String(e));
  }

  const sr = audio.sampleRate;
  const ch0 = audio.getChannelData(0);
  const ch1 = audio.numberOfChannels > 1 ? audio.getChannelData(1) : null;
  const n = ch0.length;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];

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
  const lagMin = Math.floor(fps * 60 / 190);
  const lagMax = Math.ceil(fps * 60 / 60);
  const ac = new Float32Array(lagMax + 2);
  for (let lag = lagMin - 1; lag <= lagMax + 1; lag++) {
    let s = 0;
    for (let f = 0; f + lag < frames; f++) s += smooth[f] * smooth[f + lag];
    ac[lag] = s / Math.max(1, frames - lag);
  }
  let bestLag = lagMin, best = -Infinity;
  for (let lag = lagMin; lag <= lagMax; lag++) if (ac[lag] > best) { best = ac[lag]; bestLag = lag; }
  const y0 = ac[bestLag - 1], y1 = ac[bestLag], y2 = ac[bestLag + 1];
  const delta = 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2 || 1e-9);
  const periodFrames = bestLag + delta;
  const bpmRaw = 60 * fps / periodFrames;

  const candidates = [];
  for (const mult of [0.5, 1, 2]) {
    const lag = Math.round(periodFrames * mult);
    if (lag >= lagMin && lag <= lagMax) candidates.push({ bpm: 60 * fps / lag, score: ac[lag], lag });
  }
  candidates.sort((a, b) => b.score - a.score);
  const pick = candidates.find((c) => c.bpm >= 80 && c.bpm <= 160) || candidates[0];
  const bpm = pick.bpm;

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

  const beatStrength = [];
  for (let b = 0; b < 160; b++) {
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
    durationSec: +audio.duration.toFixed(2),
    sampleRate: sr,
    channels: audio.numberOfChannels,
    bpmRaw: +bpmRaw.toFixed(2),
    bpm: +bestBpm.toFixed(2),
    offsetSec: +offsetSec.toFixed(4),
    downbeatIndex: bestBar,
    barSec: +barSec.toFixed(3),
    bars: +(audio.duration / barSec).toFixed(1),
    sections,
    beatStrength,
  };
}, b64);

if (result.error) console.log('ERROR', result.error);
else console.log(JSON.stringify(result, null, 1));
await browser.close();
