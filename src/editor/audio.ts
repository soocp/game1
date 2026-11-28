/**
 * 编辑器里的音频工具：解码 / 测速 / 波形
 *
 * 测速算法就是 analyze2.mjs 那套（能量包络 + 自相关 + BPM/相位二维细扫），
 * 挪到浏览器里跑，导入一首歌就能直接拿到 BPM 和首拍。
 */

export interface SongData {
  url: string;
  name: string;
  buffer: AudioBuffer;
  duration: number;
  bpm: number;
  offsetSec: number;
  peaks: Float32Array;
}

let sharedCtx: AudioContext | null = null;

function ctx(): AudioContext {
  if (!sharedCtx) sharedCtx = new AudioContext();
  return sharedCtx;
}

export async function loadAudio(src: string | File): Promise<AudioBuffer> {
  const buf = typeof src === 'string'
    ? await (await fetch(src)).arrayBuffer()
    : await src.arrayBuffer();
  return ctx().decodeAudioData(buf.slice(0));
}

/** 波形峰值：每桶取绝对值最大，画图用 */
export function makePeaks(buffer: AudioBuffer, buckets: number): Float32Array {
  const data = buffer.getChannelData(0);
  const out = new Float32Array(buckets);
  const step = Math.max(1, Math.floor(data.length / buckets));
  for (let i = 0; i < buckets; i++) {
    let peak = 0;
    const start = i * step;
    for (let j = 0; j < step; j += 4) {
      const v = Math.abs(data[start + j] || 0);
      if (v > peak) peak = v;
    }
    out[i] = Math.min(1, peak);
  }
  return out;
}

/**
 * 测速：返回 BPM 与首拍秒数。
 * 对 4 分钟的曲子大约 300~500ms，跑在导入时一次。
 */
export function detectTempo(buffer: AudioBuffer): { bpm: number; offsetSec: number } {
  const sr = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const n = ch0.length;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];

  const hop = 256;
  const frames = Math.floor(n / hop);
  const fps = sr / hop;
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

  // 去掉滑动平均：只留下"起音"
  const W = 20;
  const smooth = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    let c = 0;
    for (let k = -W; k <= W; k++) {
      const j = f + k;
      if (j >= 0 && j < frames) {
        s += env[j];
        c++;
      }
    }
    smooth[f] = Math.max(0, env[f] - s / c);
  }

  const lagMin = Math.max(2, Math.floor((fps * 60) / 190));
  const lagMax = Math.ceil((fps * 60) / 60);
  const ac = new Float32Array(lagMax + 2);
  for (let lag = lagMin - 1; lag <= lagMax + 1; lag++) {
    let s = 0;
    for (let f = 0; f + lag < frames; f++) s += smooth[f] * smooth[f + lag];
    ac[lag] = s / Math.max(1, frames - lag);
  }
  let bestLag = lagMin;
  let best = -Infinity;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    if (ac[lag] > best) {
      best = ac[lag];
      bestLag = lag;
    }
  }
  const y0 = ac[bestLag - 1] ?? best;
  const y1 = ac[bestLag];
  const y2 = ac[bestLag + 1] ?? best;
  const denom = y0 - 2 * y1 + y2;
  const delta = denom === 0 ? 0 : (0.5 * (y0 - y2)) / denom;
  const period = bestLag + delta;
  const bpmRaw = (60 * fps) / period;

  // 选 80~160 的倍频（半速/倍速都会出现强自相关）
  const cands: { bpm: number; score: number }[] = [];
  for (const mult of [0.5, 1, 2]) {
    const lag = Math.round(period * mult);
    if (lag >= lagMin && lag <= lagMax) cands.push({ bpm: (60 * fps) / lag, score: ac[lag] });
  }
  cands.sort((a, b) => b.score - a.score);
  const pick = cands.find((c) => c.bpm >= 80 && c.bpm <= 160) ?? cands[0];
  let bpm = pick?.bpm ?? bpmRaw;
  let phase = 0;
  let bestScore = -Infinity;

  const scoreGrid = (bpmTry: number, phaseFrames: number): number => {
    const periodT = (fps * 60) / bpmTry;
    let sum = 0;
    let cnt = 0;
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

  const periodT0 = (fps * 60) / bpm;
  for (let bt = bpm - 2; bt <= bpm + 2; bt += 0.05) {
    const pt = (fps * 60) / bt;
    for (let ph = 0; ph < pt; ph += pt * 0.02) {
      const sc = scoreGrid(bt, ph);
      if (sc > bestScore) {
        bestScore = sc;
        bpm = bt;
        phase = ph;
      }
    }
  }
  void periodT0;
  return { bpm: +bpm.toFixed(2), offsetSec: +(phase / fps).toFixed(3) };
}
